import {
  InteractionType, InteractionResponseType as Response, InteractionResponseFlags,
  MessageComponentTypes as Component, ButtonStyleTypes,
} from 'discord-interactions';
import { label } from './commands.js';

function message(content, control, ephemeral = false) {
  const data = { content };
  if (ephemeral) data.flags = InteractionResponseFlags.EPHEMERAL;
  if (control) data.components = [{ type: Component.ACTION_ROW, components: [control] }];
  return { response: { type: Response.CHANNEL_MESSAGE_WITH_SOURCE, data } };
}

const notice = text => message(text, null, true);

function result(players, moves, { winner, verb }) {
  const choices = players.map((player, i) => `${player} chose **${moves[i]}**.`);
  const summary = winner === null
    ? 'Draw!'
    : `${players[winner]} wins! ${label(moves[winner])} ${verb} ${moves[1 - winner]}.`;
  return message([...choices, '', summary].join('\n'));
}

export function createHandler(games, matches, appId) {
  return function handle({ type, data, id, member, user }) {
    if (type === InteractionType.PING) return { response: { type: Response.PONG } };
    const player = (member?.user ?? user).id;

    if (type === InteractionType.APPLICATION_COMMAND) {
      const game = games.get(data.name);
      if (!game) return notice('Unknown game.');
      const option = name => data.options?.find(entry => entry.name === name)?.value;
      const move = option('object');
      if (!game.moves.includes(move)) return notice('Invalid move.');
      const target = option('opponent');
      const opponent = target === appId ? undefined : target;
      const round = matches.start(id, game, player, move, opponent);
      if (round) {
        return result([`<@${player}>`, 'The bot'], [move, round.botMove], round.outcome);
      }
      return message(`${game.name} challenge from <@${player}> to <@${opponent}>!`, {
        type: Component.BUTTON,
        custom_id: `accept_button_${id}`,
        label: 'Accept',
        style: ButtonStyleTypes.PRIMARY,
      });
    }

    if (type !== InteractionType.MESSAGE_COMPONENT) return notice('Unsupported interaction.');
    const component = data.custom_id;
    if (component.startsWith('accept_button_')) {
      const key = component.slice('accept_button_'.length);
      const { moves, error } = matches.accept(key, player);
      if (error) return notice(error);
      const menu = message('Choose your move.', {
        type: Component.STRING_SELECT,
        custom_id: `select_choice_${key}`,
        options: moves.map(value => ({ label: label(value), value })),
      }, true);
      return { ...menu, cleanup: { method: 'DELETE' } };
    }

    if (component.startsWith('select_choice_')) {
      const key = component.slice('select_choice_'.length);
      const move = data.values?.[0];
      const round = matches.finish(key, player, move);
      if (round.error) return notice(round.error);
      const reply = result(
        [`<@${round.player}>`, `<@${player}>`], [round.firstMove, move], round.outcome,
      );
      return { ...reply, cleanup: { method: 'PATCH', body: { content: 'Move submitted.', components: [] } } };
    }
    return notice('Unknown action.');
  };
}
