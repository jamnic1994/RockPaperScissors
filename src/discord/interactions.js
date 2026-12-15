import {
  InteractionType, InteractionResponseType as Response, InteractionResponseFlags,
  MessageComponentTypes as Component, ButtonStyleTypes,
} from 'discord-interactions';
import { label } from './commands.js';
import { updateMessage } from './api.js';
import { createLogger } from '../logger.js';

// Component interactions have their own IDs. Carry the original command ID in each control.
const ACCEPT_PREFIX = 'accept_button_';
const CHOICE_PREFIX = 'select_choice_';

function message(content, control, ephemeral = false) {
  const data = { content };
  if (ephemeral) data.flags = InteractionResponseFlags.EPHEMERAL;
  if (control) data.components = [{ type: Component.ACTION_ROW, components: [control] }];
  return { response: { type: Response.CHANNEL_MESSAGE_WITH_SOURCE, data } };
}

export const notice = text => message(text, null, true);
const hasText = value => typeof value === 'string' && value.trim().length > 0;

function resolveOpponent(option, users, appId) {
  // Only an omitted opponent or this application selects bot play.
  if (!option) return {};
  const id = option.value;
  if (id && id === appId) return {};

  const user = users?.[id];
  if (typeof id !== 'string' || !id.trim() || user?.id !== id) {
    return { error: "That player couldn't be found. Please select another opponent." };
  }
  if (user.bot) {
    return { error: "You can't challenge another bot. Choose a player or leave the opponent empty to play against me." };
  }
  return { opponent: id };
}

function result(players, moves, { winner, verb }) {
  const choices = players.map((player, i) => `${player} chose **${moves[i]}**.`);
  if (winner === null) return message([...choices, '', 'Draw!'].join('\n'));

  const losingMove = moves[1 - winner];
  const summary = `${players[winner]} wins! ${label(moves[winner])} ${verb} ${losingMove}.`;
  return message([...choices, '', summary].join('\n'));
}

export function createHandler(games, matches, appId, request, logger = createLogger()) {
  // Each reply, including the private menu, belongs to the interaction that created it.
  // Retain only its edit endpoint until the round finishes or changes phase.
  function expirationEdit(token, content) {
    if (!request) return;
    const endpoint = `webhooks/${appId}/${token}/messages/@original`;
    const edit = {
      method: 'PATCH',
      body: { content, components: [], allowed_mentions: { parse: [] } },
    };
    return () => updateMessage(request, endpoint, edit, 'expireChallenge', logger);
  }

  function startChallenge(id, data, player, token) {
    const game = games.get(data.name);
    if (!game) return notice('Unknown game.');
    if (!Array.isArray(data.options) || data.options.some(entry => !hasText(entry?.name))) {
      return notice('Invalid command options. Please try again.');
    }
    if (new Set(data.options.map(entry => entry.name)).size !== data.options.length) {
      return notice('Invalid command options. Please try again.');
    }
    const option = name => data.options.find(entry => entry.name === name);
    const move = option('object')?.value;
    if (!game.moves.includes(move)) return notice('Invalid move.');
    const { opponent, error } = resolveOpponent(option('opponent'), data.resolved?.users, appId);
    if (error) return notice(error);
    const onExpire = opponent
      ? expirationEdit(token, `Challenge expired. <@${opponent}> did not accept <@${player}>'s challenge in time.`)
      : undefined;
    const round = matches.start(id, game, player, move, opponent, onExpire);
    if (round?.error) return notice(round.error);
    if (round) {
      return result([`<@${player}>`, 'The bot'], [move, round.botMove], round.outcome);
    }

    // Keep the challenger's move in match state until the opponent submits theirs.
    return message(`${game.name} challenge from <@${player}> to <@${opponent}>!`, {
      type: Component.BUTTON,
      custom_id: `${ACCEPT_PREFIX}${id}`,
      label: 'Accept',
      style: ButtonStyleTypes.PRIMARY,
    });
  }

  function acceptChallenge(key, player, token) {
    const onExpire = expirationEdit(token, 'Challenge expired. You did not submit a move in time.');
    const { moves, error } = matches.accept(key, player, onExpire);
    if (error) return notice(error);

    // Only a successful acceptance replaces the public invitation with a private menu.
    const menu = message('Choose your move.', {
      type: Component.STRING_SELECT,
      custom_id: `${CHOICE_PREFIX}${key}`,
      options: moves.map(value => ({ label: label(value), value })),
    }, true);
    return { ...menu, cleanup: { method: 'DELETE' } };
  }

  function submitMove(key, player, move) {
    const round = matches.finish(key, player, move);
    if (round.error) return notice(round.error);

    // The result is public. The PATCH only removes the controls from the private menu.
    const reply = result(
      [`<@${round.player}>`, `<@${player}>`], [round.firstMove, move], round.outcome,
    );
    return {
      ...reply,
      cleanup: {
        method: 'PATCH',
        body: { content: 'Move submitted.', components: [] },
      },
    };
  }

  return function handle(interaction) {
    const { type, data, id, member, user, token } = interaction ?? {};
    if (type === InteractionType.PING) return { response: { type: Response.PONG } };
    if (type !== InteractionType.APPLICATION_COMMAND && type !== InteractionType.MESSAGE_COMPONENT) {
      return notice('Unsupported interaction.');
    }

    // Guild interactions nest the user under member. Direct messages supply user directly.
    const player = (member?.user ?? user)?.id;
    if (!hasText(player) || !data || typeof data !== 'object' || Array.isArray(data)) {
      return notice('Invalid interaction. Please try again.');
    }
    if (type === InteractionType.APPLICATION_COMMAND) {
      if (!hasText(id) || !hasText(data.name)) return notice('Invalid command. Please try again.');
      return startChallenge(id, data, player, token);
    }

    const component = data.custom_id;
    if (!hasText(component)) return notice('Unknown action.');
    if (component.startsWith(ACCEPT_PREFIX)) {
      const key = component.slice(ACCEPT_PREFIX.length);
      if (!hasText(key) || (data.component_type !== undefined && data.component_type !== Component.BUTTON)) {
        return notice('Invalid challenge.');
      }
      return acceptChallenge(key, player, token);
    }
    if (component.startsWith(CHOICE_PREFIX)) {
      const key = component.slice(CHOICE_PREFIX.length);
      if (!hasText(key) || (data.component_type !== undefined && data.component_type !== Component.STRING_SELECT)) {
        return notice('Invalid challenge.');
      }
      if (!Array.isArray(data.values) || data.values.length !== 1 || !hasText(data.values[0])) {
        return notice('Choose one move and try again.');
      }
      return submitMove(key, player, data.values[0]);
    }
    return notice('Unknown action.');
  };
}
