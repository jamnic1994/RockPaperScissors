import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionResponseFlags, InteractionType, InteractionResponseType, ButtonStyleTypes } from 'discord-interactions';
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
    token: 'synthetic', data: { name, options, resolved },
  };
}

function click(user, control, move) {
  return {
    type: InteractionType.MESSAGE_COMPONENT, user: { id: user },
    data: { custom_id: control.custom_id, component_type: control.type, values: [move] },
  };
}

const controlOf = reply => reply.response.data.components[0].components[0];

test('malformed commands and controls return private notices without touching matches', () => {
  const unexpected = () => assert.fail('Malformed input reached the match service');
  const matches = { start: unexpected, decline: unexpected, cancel: unexpected, finish: unexpected };
  const handle = createHandler(games, matches, 'bot');
  const command = challenge('a', 'challenge', 'rock');
  const button = click('2', { custom_id: 'play:a:0' });
  const menu = click('2', { custom_id: 'select:a' }, 'rock');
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
    assert.equal(reply.afterResponse, undefined);
  }
});

function timedGame(request, registry = games, allowSelfChallenges = false) {
  let time = 0;
  const timers = new Map();
  const matches = createMatches(Math.random, {
    timeoutSeconds: 15, allowSelfChallenges,
    now: () => time,
    schedule(callback, delay) {
      timers.set(callback, time + delay);
      return () => timers.delete(callback);
    },
  });
  const handle = createHandler(registry, matches, 'bot', request);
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
    assert.equal(reply.afterResponse, undefined);
    assert.equal(timers.size, 0);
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

function session(registry = games, self = false) {
  const calls = [];
  const game = timedGame(async (path, options) => {
    calls.push({ path, ...options });
    return { json: async () => ({ id: '42' }) };
  }, registry, self);
  async function invite(id = 'a', name = 'challenge', move = 'paper') {
    const reply = game.handle(challenge(id, name, move, self ? '1' : '2'));
    await reply.afterResponse();
    const post = calls.at(-1);
    assert.equal(post.method, 'POST');
    return {
      confirmation: reply.response.data, withdraw: controlOf(reply),
      publicBody: post.body, buttons: post.body.components[0].components,
    };
  }
  return { ...game, invite, calls };
}

test('only the private confirmation shows the chosen move and withdrawal control', async () => {
  const { invite } = session();
  const { confirmation, withdraw, publicBody, buttons } = await invite();
  assert.equal(confirmation.flags, InteractionResponseFlags.EPHEMERAL);
  assert.match(confirmation.content, /📄.*Paper/);
  assert.equal(withdraw.label, 'Withdraw Challenge');
  assert.equal(withdraw.emoji.name, '↩️');
  assert.equal(publicBody.flags, undefined);
  assert.match(publicBody.content, /<@1>.*<@2>/);
  assert.match(publicBody.content, /<t:\d+:R>/);
  assert.deepEqual(buttons.map(b => b.emoji.name), ['🪨', '📄', '✂️', '❌']);
  assert.ok(buttons.every(b => !b.label && b.style === ButtonStyleTypes.SECONDARY));
  assert.deepEqual(buttons.map(b => b.custom_id), ['play:a:0', 'play:a:1', 'play:a:2', 'decline:a']);
  const other = await session().invite('a', 'challenge', 'rock');
  assert.deepEqual(other.buttons, buttons);
  assert.equal(other.publicBody.content.split('⏳')[0], publicBody.content.split('⏳')[0]);
});

test('unauthorised and malformed clicks leave the invitation playable', async () => {
  const { invite, handle, timers } = session();
  const { withdraw, buttons } = await invite();
  for (const interaction of [
    click('1', buttons[0]), click('3', buttons[0]), click('1', buttons[3]),
    click('3', buttons[3]), click('2', withdraw), click('3', withdraw),
    click('2', { type: 2, custom_id: 'play:a:8' }), click('2', { ...buttons[0], type: 3 }),
  ]) {
    const reply = handle(interaction);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(reply.afterResponse, undefined);
    assert.equal(timers.size, 1);
  }
  const result = handle(click('2', buttons[2]));
  assert.match(result.response.data.content, /<@2> wins! Scissors cuts paper/);
  assert.equal(result.response.data.flags, undefined);
  assert.equal(timers.size, 0);
});

for (const action of ['play', 'decline', 'withdraw']) {
  test(`${action} updates both replies once and blocks competing actions`, async () => {
    const { handle, invite, advance, calls, timers } = session();
    const { withdraw, buttons } = await invite();
    const clicks = {
      play: click('2', buttons[0]), decline: click('2', buttons[3]), withdraw: click('1', withdraw),
    };
    const reply = handle(clicks[action]);
    assert.equal(reply.response.type, InteractionResponseType.UPDATE_MESSAGE);
    assert.deepEqual(reply.response.data.components, []);
    for (const other of Object.values(clicks)) {
      const denied = handle(other);
      assert.equal(denied.response.data.flags, InteractionResponseFlags.EPHEMERAL);
      assert.equal(denied.afterResponse, undefined);
    }
    await reply.afterResponse();
    advance(20_000);
    assert.equal(timers.size, 0);
    assert.equal(calls.length, 2);
    const patch = calls[1];
    assert.equal(patch.method, 'PATCH');
    assert.ok(patch.path.endsWith(action === 'withdraw' ? '/42' : '/@original'));
    assert.deepEqual(patch.body.components, []);
    if (action === 'play') {
      assert.match(reply.response.data.content, /Paper covers rock/);
    } else {
      for (const data of [reply.response.data, patch.body]) {
        assert.doesNotMatch(data.content, /paper|📄/i);
        assert.match(data.content, action === 'withdraw' ? /withdr/i : /declined/i);
      }
    }
  });
}

test('enabled self-challenges support both roles and still reject unrelated bots', async () => {
  const { invite, handle } = session(games, true);
  const { buttons } = await invite();
  assert.match(handle(click('1', buttons[1])).response.data.content, /Draw!/);
  assert.match(handle(click('1', (await invite('b')).buttons[3])).response.data.content, /declined/);
  assert.match(handle(click('1', (await invite('c')).withdraw)).response.data.content, /withdrawn/);
  const command = challenge('other', 'challenge', 'rock', '2');
  command.data.resolved.users['2'].bot = true;
  assert.match(handle(command).response.data.content, /another bot/);
});

test('expiration clears both messages and stale clicks remain private', async () => {
  const { invite, advance, calls, handle, timers } = session();
  const { withdraw, buttons } = await invite();
  advance(14_999);
  assert.equal(calls.length, 1);
  advance(1);
  await Promise.resolve();
  assert.equal(timers.size, 0);
  assert.equal(calls.length, 3);
  for (const { body } of calls.slice(1)) {
    assert.match(body.content, /expired/);
    assert.doesNotMatch(body.content, /paper|📄/i);
    assert.deepEqual(body.components, []);
    assert.deepEqual(body.allowed_mentions.parse, []);
  }
  for (const interaction of [click('1', withdraw), click('2', buttons[3]), click('2', buttons[0])]) {
    const reply = handle(interaction);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.match(reply.response.data.content, /expired/);
  }
});

test('withdrawal during publication clears the eventual public message', async () => {
  let release;
  const posted = new Promise(resolve => { release = resolve; });
  const edits = [];
  const { handle } = timedGame((path, options) => options.method === 'POST' ? posted : edits.push(path));
  const reply = handle(challenge('a', 'challenge', 'paper', '2'));
  const publishing = reply.afterResponse();
  const withdrawn = handle(click('1', controlOf(reply))).afterResponse();
  release({ json: async () => ({ id: '99' }) });
  await Promise.all([publishing, withdrawn]);
  assert.deepEqual(edits, ['webhooks/bot/synthetic/messages/99']);
});

test('publication failure closes the round and clears the private control', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const edits = [];
  const { handle, timers } = timedGame(async (path, options) => {
    if (options.method === 'POST') throw new Error('private details');
    edits.push(options.body);
  });
  const reply = handle(challenge('a', 'challenge', 'rock', '2'));
  await reply.afterResponse();
  assert.equal(timers.size, 0);
  assert.deepEqual(edits[0].components, []);
  assert.match(edits[0].content, /Could not send/);
  assert.doesNotMatch(log.mock.calls[0].arguments[0], /private details|synthetic/);
});

test('failed expiration edits log safely and never reactivate a challenge', async t => {
  const log = t.mock.method(console, 'warn', () => {});
  const { handle, advance } = timedGame(async (path, options) => {
    if (options.method === 'POST') return { json: async () => ({ id: '42' }) };
    throw new Error('private details');
  });
  const reply = handle(challenge('a', 'challenge', 'rock', '2'));
  await reply.afterResponse();
  advance(15_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.mock.callCount(), 2);
  for (const call of log.mock.calls) assert.doesNotMatch(call.arguments[0], /private details|webhooks/);
  assert.match(handle(click('1', controlOf(reply))).response.data.content, /expired/);
});

test('a failed private edit cannot reopen a completed round', async t => {
  const log = t.mock.method(console, 'warn', () => {});
  const { handle, timers } = timedGame(async (path, options) => {
    if (options.method === 'POST') return { json: async () => ({ id: '42' }) };
    throw new Error('private details');
  });
  const invite = handle(challenge('a', 'challenge', 'rock', '2'));
  await invite.afterResponse();
  const play = click('2', { type: 2, custom_id: 'play:a:0' });
  const result = handle(play);
  await result.afterResponse();
  assert.match(result.response.data.content, /Draw!/);
  assert.equal(timers.size, 0);
  assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).operation, 'updateConfirmation');
  assert.match(handle(play).response.data.content, /no longer active/);
});

test('larger games use a select and reject malformed choices without ending the round', async () => {
  const registry = new Map([['five', {
    name: 'Five', moves: ['one', 'two', 'three', 'four', 'five'],
    resolve: (first, second) => {
      assert.equal(first, second);
      return { winner: null };
    },
  }]]);
  const { invite, handle } = session(registry);
  const { publicBody } = await invite('a', 'five', 'five');
  const [menu] = publicBody.components[0].components;
  assert.equal(menu.options.length, 5);
  assert.equal(publicBody.components[1].components[0].custom_id, 'decline:a');
  const interaction = click('2', menu, '4');
  for (const values of [undefined, '4', [], ['5'], ['0', '4']]) {
    const malformed = { ...interaction, data: { ...interaction.data, values } };
    assert.equal(handle(malformed).response.data.flags, InteractionResponseFlags.EPHEMERAL);
  }
  assert.match(handle(interaction).response.data.content, /Draw!/);
});

test('a second strategy drives command choices and simultaneous matches', async () => {
  const registry = new Map(games);
  registry.set('duel', {
    name: 'Duel', moves: ['high', 'low'],
    resolve: () => ({ winner: 0, verb: 'beats' }),
  });
  const { invite, handle } = session(registry);
  const duel = await invite('a', 'duel', 'high');
  const rps = await invite('b', 'challenge', 'rock');
  const choices = buildCommands(registry)[1].options[0].choices;
  assert.deepEqual(duel.buttons.slice(0, 2).map(b => b.label), choices.map(c => c.name));
  assert.match(handle(click('2', rps.buttons[0])).response.data.content, /Draw!/);
  assert.match(handle(click('2', duel.buttons[1])).response.data.content, /High beats low/);
});
