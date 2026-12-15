import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionResponseFlags, InteractionType } from 'discord-interactions';
import { games } from '../src/games/index.js';
import { createMatches } from '../src/matches.js';
import { buildCommands } from '../src/discord/commands.js';
import { createHandler } from '../src/discord/interactions.js';

function challenge(id, name, move, opponent) {
  const options = [{ name: 'object', value: move }];
  if (opponent !== undefined) options.push({ name: 'opponent', type: 6, value: opponent });
  const resolved = opponent ? { users: { [opponent]: { id: opponent } } } : undefined;
  return {
    type: InteractionType.APPLICATION_COMMAND, id, member: { user: { id: '1' } },
    data: { name, options, resolved },
  };
}

function click(user, control, move) {
  return {
    type: InteractionType.MESSAGE_COMPONENT, user: { id: user },
    data: { custom_id: control.custom_id, values: [move] },
  };
}

const controlOf = reply => reply.response.data.components[0].components[0];

test('malformed commands and controls return private notices without touching matches', () => {
  const unexpected = () => assert.fail('Malformed input reached the match service');
  const matches = { start: unexpected, accept: unexpected, finish: unexpected };
  const handle = createHandler(games, matches, 'bot');
  const command = challenge('a', 'challenge', 'rock');
  const button = click('2', { custom_id: 'accept_button_a' });
  const menu = click('2', { custom_id: 'select_choice_a' }, 'rock');
  const move = command.data.options[0];
  const invalid = [
    null, undefined, {}, { type: 999 }, { ...command, data: null },
    { ...command, member: {} }, { ...button, user: null }, { ...command, id: '' },
    ...[undefined, {}, [], [null], [move, move]].map(options => ({
      ...command, data: { ...command.data, options },
    })),
    ...[null, 123, '', 'accept_button_', 'select_choice_', 'unknown'].map(custom_id => ({
      ...button, data: { custom_id },
    })),
    { ...button, data: { ...button.data, component_type: 3 } },
    { ...menu, data: { ...menu.data, component_type: 2 } },
    ...[undefined, 'rock', [], [null], ['rock', 'paper']].map(values => ({
      ...menu, data: { ...menu.data, values },
    })),
  ];
  for (const interaction of invalid) {
    const reply = handle(interaction);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(reply.response.data.components, undefined);
    assert.equal(reply.cleanup, undefined);
  }
});

function timedGame(request) {
  let time = 0;
  const timers = new Map();
  const matches = createMatches(Math.random, {
    timeoutSeconds: 15,
    now: () => time,
    schedule(callback, delay) {
      timers.set(callback, time + delay);
      return () => timers.delete(callback);
    },
  });
  const handle = createHandler(games, matches, 'bot', request);
  function advance(ms) {
    time += ms;
    for (const [callback, deadline] of timers) {
      if (time >= deadline) {
        timers.delete(callback);
        callback();
      }
    }
  }
  return { handle, advance, timers };
}

test('invalid opponents receive private errors without creating invitations or timers', () => {
  const { handle, timers } = timedGame();
  const invalid = /couldn't be found/;
  for (const [id, user, expected] of [
    ['1', { id: '1' }, /challenge yourself/],
    ['2', { id: '2', bot: true }, /another bot/],
    ['2', undefined, invalid],
    ['2', { id: '3' }, invalid],
    ['', undefined, invalid],
    [null, undefined, invalid],
    [42, { id: 42 }, invalid],
  ]) {
    const command = challenge('a', 'challenge', 'rock', id);
    command.data.resolved = user ? { users: { [id]: user } } : undefined;
    const reply = handle(command);
    assert.match(reply.response.data.content, expected);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(reply.response.data.components, undefined);
    assert.equal(reply.cleanup, undefined);
    assert.equal(timers.size, 0);
  }
});

test('self-test mode allows a full round but still rejects unrelated bots', () => {
  const matches = createMatches(Math.random, { allowSelfChallenges: 'true' });
  const handle = createHandler(games, matches, 'bot');
  const invite = handle(challenge('self', 'challenge', 'rock', '1'));
  const menu = handle(click('1', controlOf(invite)));
  const result = handle(click('1', controlOf(menu), 'rock'));
  assert.match(result.response.data.content, /Draw!/);

  const command = challenge('other', 'challenge', 'rock', '2');
  command.data.resolved.users['2'].bot = true;
  assert.match(handle(command).response.data.content, /another bot/);
});

test('only the active reply expires automatically at the original deadline', () => {
  const edits = [];
  const { handle, advance, timers } = timedGame((path, edit) => edits.push({ path, edit }));
  function invite(id) {
    return controlOf(handle({ ...challenge(id, 'challenge', 'paper', '2'), token: id }));
  }
  const unanswered = invite('invitation');
  const accepted = invite('accepted');
  const completed = invite('completed');
  advance(10_000);
  handle({ ...click('3', unanswered), token: 'denied' });
  const menu = controlOf(handle({ ...click('2', accepted), token: 'private-menu' }));
  handle({ ...click('2', accepted), token: 'duplicate' });
  const other = controlOf(handle(click('2', completed)));
  handle(click('2', other, 'rock'));
  handle(challenge('bot-round', 'challenge', 'rock'));
  assert.equal(timers.size, 2);

  advance(4999);
  assert.equal(edits.length, 0);
  advance(1);
  assert.equal(timers.size, 0);
  assert.deepEqual(edits.map(entry => entry.path), [
    'webhooks/bot/invitation/messages/@original',
    'webhooks/bot/private-menu/messages/@original',
  ]);
  assert.match(edits[0].edit.body.content, /did not accept/);
  assert.match(edits[1].edit.body.content, /did not submit/);
  for (const { edit } of edits) {
    assert.equal(edit.method, 'PATCH');
    assert.deepEqual(edit.body.components, []);
    assert.deepEqual(edit.body.allowed_mentions.parse, []);
    assert.doesNotMatch(edit.body.content, /paper/i);
  }
  assert.match(handle(click('2', menu, 'rock')).response.data.content, /expired/);
  advance(15_000);
  assert.equal(edits.length, 2);
});

test('failed automatic edits leave the match expired and log only a safe message', async t => {
  const log = t.mock.method(console, 'warn', () => {});
  const { handle, advance } = timedGame(async () => { throw new Error('private details'); });
  const button = controlOf(handle(challenge('a', 'challenge', 'rock', '2')));
  advance(15_000);
  await Promise.resolve();
  assert.equal(log.mock.callCount(), 1);
  const [line] = log.mock.calls[0].arguments;
  assert.doesNotMatch(line, /private details|webhooks/);
  assert.equal(JSON.parse(line).message, 'Could not update an expired challenge message.');
  const reply = handle(click('2', button));
  assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  assert.match(reply.response.data.content, /expired/);
});

test('expired buttons and menus return private notices without revealing moves', () => {
  let time = 0;
  const matches = createMatches(Math.random, { timeoutSeconds: 1, now: () => time });
  const handle = createHandler(games, matches, 'bot');
  const button = controlOf(handle(challenge('a', 'challenge', 'paper', '2')));
  const other = controlOf(handle(challenge('b', 'challenge', 'paper', '2')));
  const menu = controlOf(handle(click('2', other)));

  time = 1001;
  for (const interaction of [click('2', button), click('2', menu, 'rock')]) {
    const reply = handle(interaction);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.match(reply.response.data.content, /expired/);
    assert.doesNotMatch(reply.response.data.content, /paper|rock/i);
    assert.equal(reply.cleanup, undefined);
  }
});

test('omitting the opponent or selecting the app plays the bot', () => {
  const handle = createHandler(games, createMatches(() => 0), 'bot');
  for (const opponent of [undefined, 'bot']) {
    const command = challenge('a', 'challenge', 'paper', opponent);
    if (opponent) command.data.resolved.users[opponent].bot = true;
    const reply = handle(command);
    assert.match(reply.response.data.content, /<@1> wins! Paper covers rock/);
  }
});

test('only the opponent can accept and finish, and each match resolves once', () => {
  const handle = createHandler(games, createMatches(), 'bot');
  const invitation = handle(challenge('a', 'challenge', 'paper', '2'));
  assert.doesNotMatch(invitation.response.data.content, /\*\*paper\*\*/);
  const button = controlOf(invitation);
  const denied = handle(click('3', button));
  assert.equal(denied.cleanup, undefined);
  assert.equal(denied.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  const menu = handle(click('2', button));
  assert.equal(menu.cleanup.method, 'DELETE');
  assert.equal(menu.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  const select = controlOf(menu);
  assert.equal(handle(click('3', select, 'rock')).cleanup, undefined);
  assert.equal(handle(click('2', select, 'bad')).cleanup, undefined);
  const reply = handle(click('2', select, 'scissors'));
  assert.match(reply.response.data.content, /<@2> wins! Scissors cuts paper/);
  assert.equal(reply.response.data.flags, undefined);
  assert.equal(handle(click('2', select, 'rock')).cleanup, undefined);
});

test('a second strategy drives command choices and simultaneous matches', () => {
  const registry = new Map(games);
  registry.set('duel', {
    name: 'Duel',
    moves: ['high', 'low'],
    resolve(first, second) {
      if (first === second) return { winner: null };
      return { winner: first === 'high' ? 0 : 1, verb: 'beats' };
    },
  });
  const commands = buildCommands(registry);
  assert.deepEqual(commands.map(c => c.name), ['challenge', 'duel']);
  const handle = createHandler(registry, createMatches(), 'bot');
  const duel = handle(challenge('a', 'duel', 'high', '2'));
  const rps = handle(challenge('b', 'challenge', 'rock', '2'));
  const duelMenu = controlOf(handle(click('2', controlOf(duel))));
  assert.deepEqual(duelMenu.options.map(o => o.value), ['high', 'low']);
  assert.deepEqual(commands[1].options[0].choices.map(c => c.value), ['high', 'low']);

  // Finish in reverse order to check that each menu still targets its own match.
  const rpsMenu = controlOf(handle(click('2', controlOf(rps))));
  assert.match(handle(click('2', rpsMenu, 'rock')).response.data.content, /Draw!/);
  assert.match(handle(click('2', duelMenu, 'low')).response.data.content, /High beats low/);
});
