import {
  InteractionType, InteractionResponseType as Response, InteractionResponseFlags,
  MessageComponentTypes as Component, ButtonStyleTypes,
} from 'discord-interactions';
import { label } from './commands.js';
import { failureFields, updateMessage } from './api.js';
import { createLogger } from '../logger.js';

const icons = new Map([['rock', '🪨'], ['paper', '📄'], ['scissors', '✂️']]);
const row = components => ({ type: Component.ACTION_ROW, components });
const button = (custom_id, name, label) => ({
  type: Component.BUTTON, style: ButtonStyleTypes.SECONDARY, custom_id,
  ...(name && { emoji: { name } }), ...(label && { label }),
});

function invitationControls(id, moves) {
  const decline = button(`decline:${id}`, '❌');
  // A single Discord row fits four moves plus Decline. Larger games use a select.
  if (moves.length > 4) {
    return [row([{
      type: Component.STRING_SELECT, custom_id: `select:${id}`,
      options: moves.map((move, index) => ({ label: label(move), value: String(index) })),
    }]), row([decline])];
  }
  const choices = moves.map((move, index) => {
    const icon = icons.get(move);
    return button(`play:${id}:${index}`, icon, icon ? undefined : label(move));
  });
  return [row([...choices, decline])];
}

function message(content, components = [], ephemeral = false) {
  const data = { content };
  if (ephemeral) data.flags = InteractionResponseFlags.EPHEMERAL;
  if (components.length) data.components = components;
  return { response: { type: Response.CHANNEL_MESSAGE_WITH_SOURCE, data } };
}

const closed = content => ({ content, components: [], allowed_mentions: { parse: [] } });
export const notice = text => message(text, [], true);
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

function displayMove(move) {
  const icon = icons.get(move);
  return icon ? `${icon} **${label(move)}**` : `**${label(move)}**`;
}

function resultText(players, moves, { winner, verb }, multiplayer = false) {
  const choices = players.map((player, i) => {
    const choice = multiplayer ? displayMove(moves[i]) : `**${moves[i]}**`;
    return `${player} chose ${choice}.`;
  });
  if (winner === null) return [...choices, '', 'Draw!'].join('\n');

  const losingMove = moves[1 - winner];
  const summary = `${players[winner]} wins! ${label(moves[winner])} ${verb} ${losingMove}.`;
  return [...choices, '', summary].join('\n');
}

export function createHandler(games, matches, appId, request, logger = createLogger()) {
  // Keep Discord reply addresses outside match state and release them on every terminal action.
  const invitations = new Map();

  function edit(endpoint, content, operation) {
    return updateMessage(request, endpoint, { method: 'PATCH', body: closed(content) }, operation, logger);
  }

  async function updatePublic(invitation, content, operation) {
    // Withdrawal or expiration can win while Discord is still creating the public reply.
    const endpoint = await invitation.publicEndpoint;
    if (endpoint) await edit(endpoint, content, operation);
  }

  async function publish(id, player, webhook, invitation, body) {
    try {
      const response = await request(webhook, { method: 'POST', body });
      const { id: messageId } = await response.json();
      if (!hasText(messageId)) throw new Error('Missing invitation ID');
      return `${webhook}/messages/${messageId}`;
    } catch (error) {
      logger.error('invitationFailed', failureFields(error, 'publishInvitation'));
      if (invitations.get(id) !== invitation) return;
      const result = matches.cancel(id, player);
      if (result.error) return;
      invitations.delete(id);
      await edit(invitation.privateEndpoint, 'Could not send the challenge. Please try again.', 'updateConfirmation');
    }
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
    if (!opponent) {
      const round = matches.start(id, game, player, move);
      return message(resultText([`<@${player}>`, 'The bot'], [move, round.botMove], round.outcome));
    }

    const webhook = `webhooks/${appId}/${token}`;
    const invitation = { moves: game.moves, privateEndpoint: `${webhook}/messages/@original` };
    const round = matches.start(id, game, player, move, opponent, () => {
      invitations.delete(id);
      const content = `Challenge expired. <@${opponent}> did not respond to <@${player}> in time.`;
      return Promise.all([
        edit(invitation.privateEndpoint, 'Challenge expired.', 'expireChallenge'),
        updatePublic(invitation, content, 'expireChallenge'),
      ]);
    });
    if (round.error) return notice(round.error);
    invitations.set(id, invitation);

    const deadline = Math.ceil(Date.now() / 1000) + round.timeoutSeconds;
    const expires = `⏳ Expires <t:${deadline}:R>`;
    const confirmation = message(
      `**Challenge sent to <@${opponent}>**\nYour move: ${displayMove(move)}\n${expires}`,
      [row([button(`withdraw:${id}`, '↩️', 'Withdraw Challenge')])], true,
    );
    // The private original is editable via @original. Only the public follow-up mentions the opponent.
    const body = {
      content: `🎮 **${game.name}**\n<@${player}> has challenged <@${opponent}>!\nChoose a move to play or ❌ to decline.\n${expires}`,
      components: invitationControls(id, game.moves),
      allowed_mentions: { users: [opponent] },
    };
    return {
      ...confirmation,
      async afterResponse() {
        invitation.publicEndpoint = publish(id, player, webhook, invitation, body);
        await invitation.publicEndpoint;
      },
    };
  }

  function respond(data, player) {
    const parts = /^(play|select|decline|withdraw):([a-zA-Z0-9_-]+)(?::(\d+))?$/.exec(data.custom_id);
    if (!parts) return notice('Unknown action.');
    const [, action, id, index] = parts;
    const select = action === 'select';
    const expected = select ? Component.STRING_SELECT : Component.BUTTON;
    if (data.component_type !== expected || (action === 'play') !== (index !== undefined)) {
      return notice('Invalid challenge.');
    }
    const invitation = invitations.get(id);
    if (!invitation) return notice('This challenge has expired or is no longer active. Start a new round.');

    // Update the clicked message directly. Only the other message needs a REST edit.
    function complete(publicText, privateText) {
      invitations.delete(id);
      const withdraw = action === 'withdraw';
      return {
        response: { type: Response.UPDATE_MESSAGE, data: closed(withdraw ? privateText : publicText) },
        afterResponse: () => withdraw
          ? updatePublic(invitation, publicText, 'updateInvitation')
          : edit(invitation.privateEndpoint, privateText, 'updateConfirmation'),
      };
    }

    if (action === 'withdraw') {
      const round = matches.cancel(id, player);
      if (round.error) return notice(round.error);
      return complete(`<@${player}> withdrew their challenge to <@${round.opponent}>.`, 'Challenge withdrawn.');
    }
    if (action === 'decline') {
      const round = matches.decline(id, player);
      if (round.error) return notice(round.error);
      return complete(`<@${player}> declined the challenge from <@${round.player}>.`, 'Challenge declined.');
    }

    if (select !== (invitation.moves.length > 4)) return notice('Invalid challenge.');
    if (select && (!Array.isArray(data.values) || data.values.length !== 1 || !hasText(data.values[0]))) {
      return notice('Choose one move and try again.');
    }
    const choice = select ? data.values[0] : index;
    if (!/^\d+$/.test(choice) || !Object.hasOwn(invitation.moves, choice)) return notice('Invalid move.');
    const move = invitation.moves[choice];
    const round = matches.finish(id, player, move);
    if (round.error) return notice(round.error);
    const text = resultText([`<@${round.player}>`, `<@${player}>`], [round.firstMove, move], round.outcome, true);
    return complete(text, 'Challenge completed.');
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

    if (!hasText(data.custom_id)) return notice('Unknown action.');
    return respond(data, player);
  };
}
