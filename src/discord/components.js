import { MessageComponentTypes as Component, ButtonStyleTypes } from 'discord-interactions';
import { label, moveIcon } from './messages.js';

// Move buttons encode the index in the ID. Select menus send it in values instead.
const actions = {
  pick: { type: Component.BUTTON, indexed: true },
  play: { type: Component.BUTTON, indexed: true },
  choose: { type: Component.STRING_SELECT },
  select: { type: Component.STRING_SELECT },
  cancel: { type: Component.BUTTON, label: 'Cancel' },
  back: { type: Component.BUTTON, emoji: '↩️', label: 'Back' },
  decline: { type: Component.BUTTON, emoji: '❌' },
  withdraw: { type: Component.BUTTON, emoji: '↩️', label: 'Withdraw Challenge' },
  again: { type: Component.BUTTON, emoji: '🔄', label: 'Play Again' },
  rematch: { type: Component.BUTTON, emoji: '🔄', label: 'Rematch' },
};

const row = components => ({ type: Component.ACTION_ROW, components });
// Reserve the fifth button for Cancel, Back or Decline.
const usesMenu = moves => moves.length > 4;

function button(action, id, move, index) {
  const definition = actions[action];
  const emoji = definition.indexed ? moveIcon(move) : definition.emoji;
  const text = definition.indexed && !emoji ? label(move) : definition.label;
  return {
    type: definition.type,
    style: ButtonStyleTypes.SECONDARY,
    custom_id: definition.indexed ? `${action}:${id}:${index}` : `${action}:${id}`,
    ...(emoji && { emoji: { name: emoji } }),
    ...(text && { label: text }),
  };
}

export const withdrawControls = id => [row([button('withdraw', id)])];
export const playAgainControls = id => [row([button('again', id)])];
export const rematchControls = id => [row([button('rematch', id)])];

export function moveControls(id, moves, mode = 'invitation') {
  const privatePicker = mode !== 'invitation';
  const exitAction = { invitation: 'decline', initial: 'cancel', replay: 'back' }[mode];
  const exit = button(exitAction, id);
  if (usesMenu(moves)) {
    const action = privatePicker ? 'choose' : 'select';
    const menu = {
      type: actions[action].type,
      custom_id: `${action}:${id}`,
      options: moves.map((move, index) => ({ label: label(move), value: String(index) })),
    };
    return [row([menu]), row([exit])];
  }
  const action = privatePicker ? 'pick' : 'play';
  const choices = moves.map((move, index) => button(action, id, move, index));
  return [row([...choices, exit])];
}

export function parseComponent(data) {
  const parts = typeof data?.custom_id === 'string' &&
    /^([a-z]+):([a-zA-Z0-9_-]+)(?::(\d+))?$/.exec(data.custom_id);
  if (!parts || !Object.hasOwn(actions, parts[1])) return { error: 'Unknown action.' };

  const [, action, id, index] = parts;
  const definition = actions[action];
  if (data.component_type !== definition.type || Boolean(definition.indexed) !== (index !== undefined)) {
    return { error: 'Invalid challenge.' };
  }
  if (definition.type === Component.STRING_SELECT) {
    const { values } = data;
    if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== 'string' || !/^\d+$/.test(values[0])) {
      return { error: 'Invalid move.' };
    }
    return { action, id, index: values[0] };
  }
  return definition.indexed ? { action, id, index } : { action, id };
}

// Resolve the index against the active game's moves, never a move name supplied by the client.
export function selectedMove(moves, { action, index }) {
  if (index === undefined) return;
  const fromMenu = actions[action].type === Component.STRING_SELECT;
  if (fromMenu === usesMenu(moves) && Object.hasOwn(moves, index)) return moves[index];
}
