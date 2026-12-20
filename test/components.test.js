import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageComponentTypes as Component, ButtonStyleTypes } from 'discord-interactions';
import {
  moveControls, parseComponent, playAgainControls, rematchControls, selectedMove, withdrawControls,
} from '../src/discord/components.js';

const id = 'round_42-A';
const moves = ['rock', 'paper', 'scissors'];

function click(control, values) {
  return parseComponent({ custom_id: control.custom_id, component_type: control.type, values });
}

function checkButton(button, action, emoji, label) {
  assert.equal(button.type, Component.BUTTON);
  assert.equal(button.style, ButtonStyleTypes.SECONDARY);
  assert.equal(button.custom_id, `${action}:${id}`);
  assert.equal(button.emoji?.name, emoji);
  assert.equal(button.label, label);
  assert.deepEqual(click(button), { action, id });
}

for (const [build, action, emoji, label] of [
  [withdrawControls, 'withdraw', '↩️', 'Withdraw Challenge'],
  [playAgainControls, 'again', '🔄', 'Play Again'],
  [rematchControls, 'rematch', '🔄', 'Rematch'],
]) {
  test(`${label} generates one button with a round-trip identifier`, () => {
    const rows = build(id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, Component.ACTION_ROW);
    assert.equal(rows[0].components.length, 1);
    checkButton(rows[0].components[0], action, emoji, label);
  });
}

for (const [mode, buttonAction, menuAction, exit, emoji, label] of [
  ['initial', 'pick', 'choose', 'cancel', undefined, 'Cancel'],
  ['replay', 'pick', 'choose', 'back', '↩️', 'Back'],
  ['invitation', 'play', 'select', 'decline', '❌', undefined],
]) {
  test(`${mode} buttons preserve the move order, icons and exit action`, () => {
    const rows = moveControls(id, moves, mode);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, Component.ACTION_ROW);
    const buttons = rows[0].components;
    assert.equal(buttons.length, 4);
    for (const [i, icon] of ['🪨', '📄', '✂️'].entries()) {
      const button = buttons[i];
      assert.equal(button.custom_id, `${buttonAction}:${id}:${i}`);
      assert.equal(button.emoji.name, icon);
      assert.equal(button.label, undefined);
      assert.equal(button.style, ButtonStyleTypes.SECONDARY);
      const parsed = click(button);
      assert.deepEqual(parsed, { action: buttonAction, id, index: String(i) });
      assert.equal(selectedMove(moves, parsed), moves[i]);
    }
    checkButton(buttons[3], exit, emoji, label);
  });

  test(`${mode} uses a menu and separate exit row for five moves`, () => {
    const choices = ['one', 'two', 'three', 'four', 'five'];
    const rows = moveControls(id, choices, mode);
    assert.deepEqual(rows.map(r => r.components.length), [1, 1]);
    const [menu] = rows[0].components;
    assert.equal(menu.type, Component.STRING_SELECT);
    assert.equal(menu.custom_id, `${menuAction}:${id}`);
    assert.deepEqual(menu.options.map(o => o.label), ['One', 'Two', 'Three', 'Four', 'Five']);
    for (const [i, option] of menu.options.entries()) {
      const parsed = click(menu, [option.value]);
      assert.deepEqual(parsed, { action: menuAction, id, index: String(i) });
      assert.equal(selectedMove(choices, parsed), choices[i]);
    }
    checkButton(rows[1].components[0], exit, emoji, label);
  });
}

test('four text moves still fit beside the decline button', () => {
  const [row] = moveControls(id, ['one', 'two', 'three', 'four']);
  assert.equal(row.components.length, 5);
  assert.equal(row.components[3].label, 'Four');
  assert.equal(row.components[3].emoji, undefined);
  checkButton(row.components[4], 'decline', '❌', undefined);
});

test('unknown actions and malformed IDs cannot be routed', () => {
  for (const custom_id of [null, 12, '', 'constructor:a', 'other:a', 'pick::0', 'play:a:-1', 'back:a:0:1', 'play:a b:0']) {
    assert.deepEqual(parseComponent({ custom_id, component_type: Component.BUTTON }), { error: 'Unknown action.' });
  }
});

test('component types and index requirements must match the action', () => {
  for (const custom_id of ['pick:a', 'play:a', 'cancel:a:0', 'again:a:1', 'select:a', 'choose:a']) {
    assert.deepEqual(parseComponent({ custom_id, component_type: Component.BUTTON }), { error: 'Invalid challenge.' });
  }
  for (const custom_id of ['play:a:0', 'rematch:a', 'choose:a:0']) {
    assert.deepEqual(parseComponent({ custom_id, component_type: Component.STRING_SELECT }), { error: 'Invalid challenge.' });
  }
});

test('menus accept exactly one numeric string', () => {
  const menu = { custom_id: 'select:a', type: Component.STRING_SELECT };
  for (const values of [undefined, '1', [], [1], [''], ['one'], ['0', '1'], ['-1'], ['1.2']]) {
    assert.deepEqual(click(menu, values), { error: 'Invalid move.' });
  }
});

test('move resolution rejects out-of-range indices and the wrong control for the game', () => {
  const large = [...moves, 'four', 'five'];
  const [button] = moveControls(id, moves)[0].components;
  const [menu] = moveControls(id, large)[0].components;
  assert.equal(selectedMove(moves, click(menu, ['0'])), undefined);
  assert.equal(selectedMove(large, click(button)), undefined);
  assert.equal(selectedMove(large, click(menu, ['5'])), undefined);
  assert.equal(selectedMove(moves, click({ ...button, custom_id: 'play:a:3' })), undefined);
});
