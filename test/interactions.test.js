import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionResponseFlags, InteractionType, InteractionResponseType, ButtonStyleTypes } from 'discord-interactions';
import { games } from '../src/games/index.js';
import { createMatches } from '../src/matches.js';
import { buildCommands } from '../src/discord/commands.js';
import { createHandler } from '../src/discord/interactions.js';
import { createDiscordRequest } from '../src/discord/api.js';

function challenge(id, name, opponent) {
  const options = [];
  if (opponent !== undefined) options.push({ name: 'opponent', type: 6, value: opponent });
  const resolved = opponent ? { users: { [opponent]: { id: opponent } } } : undefined;
  return {
    type: InteractionType.APPLICATION_COMMAND, id, member: { user: { id: '1' } },
    token: 'original', data: { type: 1, name, options, resolved },
  };
}

let clickId = 0;
function click(user, control, move) {
  return {
    id: `click-${++clickId}`, type: InteractionType.MESSAGE_COMPONENT, token: 'synthetic', user: { id: user },
    data: { custom_id: control.custom_id, component_type: control.type, values: [move] },
  };
}

const controlOf = reply => reply.response.data.components[0].components[0];

test('malformed commands and controls return private notices without touching matches', () => {
  const unexpected = () => assert.fail('Malformed input reached the match service');
  const matches = { start: unexpected, decline: unexpected, cancel: unexpected, finish: unexpected };
  const handle = createHandler(games, matches, 'bot');
  const command = challenge('a', 'challenge', '2');
  const button = click('2', { custom_id: 'play:a:0' });
  const menu = click('2', { custom_id: 'select:a' }, 'rock');
  const move = command.data.options[0];
  const invalid = [
    null, undefined, {}, { type: 999 }, { ...command, data: null },
    { ...command, member: {} }, { ...button, user: null }, { ...command, id: '' },
    ...[null, {}, [{ name: 'object', value: 'rock' }], [null], [move, move]].map(options => ({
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
  const events = [];
  const timers = new Map();
  const clock = {
    now: () => time,
    schedule(callback, delay) {
      timers.set(callback, time + delay);
      return () => timers.delete(callback);
    },
  };
  const matches = createMatches(Math.random, {
    ...clock, timeoutSeconds: 15, allowSelfChallenges,
    wallNow: () => 1_700_000_000_001 + time,
    debug: event => events.push(event),
  });
  const handle = createHandler(registry, matches, 'bot', request, undefined, clock);
  function advance(ms) {
    time += ms;
    for (const [callback, deadline] of timers) {
      if (time >= deadline) {
        timers.delete(callback);
        callback();
      }
    }
  }
  return { handle, advance, timers, events };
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
    const command = challenge('a', 'challenge', id);
    command.data.resolved = user ? { users: { [id]: user } } : undefined;
    const reply = handle(command);
    assert.match(reply.response.data.content, expected);
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(reply.response.data.components, undefined);
    assert.equal(reply.afterResponse, undefined);
    assert.equal(timers.size, 0);
  }
});

function choose(handle, command, index) {
  const picker = handle(command);
  assert.equal(picker.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  assert.equal(picker.afterResponse, undefined);
  const controls = picker.response.data.components[0].components;
  return handle(controls[0].options
    ? click('1', controls[0], String(index))
    : click('1', controls[index]));
}

for (const [index, choice, summary] of [
  [0, '🪨 **Rock**', "🤝 **It's a draw!**"],
  [1, '📄 **Paper**', '🏆 **You win!** Paper covers rock.'],
  [2, '✂️ **Scissors**', '🤖 **The bot wins!** Rock crushes scissors.'],
]) {
  test(`bot result updates only the private picker for ${choice}`, () => {
    const calls = [];
    const handle = createHandler(games, createMatches(() => 0), 'bot', () => calls.push('request'));
    const explicit = challenge('b', 'challenge', 'bot');
    explicit.data.resolved.users.bot.bot = true;
    const implicit = challenge('c', 'challenge');
    delete implicit.data.options;
    for (const command of [implicit, explicit, contextChallenge('bot')]) {
      const reply = choose(handle, command, index);
      assert.equal(reply.response.type, InteractionResponseType.UPDATE_MESSAGE);
      assert.equal(controlOf(reply).label, 'Play Again');
      assert.equal(controlOf(reply).emoji.name, '🔄');
      assert.equal(reply.response.data.content, [
        '🎮 **Rock Paper Scissors**', '',
        `You chose ${choice}.`, 'The bot chose 🪨 **Rock**.', '', summary,
      ].join('\n'));
      assert.equal(reply.afterResponse, undefined);
    }
    assert.deepEqual(calls, []);
  });
}

function session(registry = games, self = false) {
  const calls = [];
  const game = timedGame(async (path, options) => {
    calls.push({ path, ...options });
    return { id: '42' };
  }, registry, self);
  async function invite(id = 'a', name = 'challenge', move = 'paper') {
    const reply = choose(game.handle, challenge(id, name, self ? '1' : '2'), registry.get(name).moves.indexOf(move));
    assert.equal(reply.response.type, InteractionResponseType.UPDATE_MESSAGE);
    await reply.afterResponse();
    const post = calls.at(-1);
    assert.equal(post.method, 'POST');
    assert.equal(post.responseType, 'json');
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
  assert.equal(confirmation.flags, undefined);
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
  assert.match(result.response.data.content, /🏆 \*\*<@2> wins!\*\* Scissors cuts paper\.$/);
  assert.equal(result.response.data.flags, undefined);
  assert.deepEqual([...timers.values()], [300_000]);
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
    if (action === 'play') {
      assert.equal(reply.response.data.components.length, 1);
      assert.equal(reply.response.data.components[0].components.length, 1);
      assert.equal(controlOf(reply).label, 'Rematch');
      assert.equal(controlOf(reply).emoji.name, '🔄');
    } else {
      assert.deepEqual(reply.response.data.components, []);
    }
    for (const other of Object.values(clicks)) {
      const denied = handle(other);
      assert.equal(denied.response.data.flags, InteractionResponseFlags.EPHEMERAL);
      assert.equal(denied.afterResponse, undefined);
    }
    await reply.afterResponse();
    advance(20_000);
    assert.equal(timers.size, action === 'play' ? 1 : 0);
    assert.equal(calls.length, 2);
    const patch = calls[1];
    assert.equal(patch.method, 'PATCH');
    assert.equal(patch.responseType, 'none');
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
  assert.match(handle(click('1', buttons[1])).response.data.content, /🤝 \*\*It's a draw!\*\*$/);
  assert.match(handle(click('1', (await invite('b')).buttons[3])).response.data.content, /declined/);
  assert.match(handle(click('1', (await invite('c')).withdraw)).response.data.content, /withdrawn/);
  const command = challenge('other', 'challenge', '2');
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

test('both messages show the same whole-second deadline from move submission', async () => {
  const { handle, calls, advance, timers } = session();
  const picker = handle(challenge('a', 'challenge', '2'));
  advance(2_998);
  const reply = handle(click('1', controlOf(picker)));
  advance(2_000);
  await reply.afterResponse();
  assert.match(reply.response.data.content, /<t:1700000017:R>/);
  assert.match(calls[0].body.content, /<t:1700000017:R>/);
  assert.deepEqual([...timers.values()], [17_998]);
  advance(12_999);
  assert.equal(timers.size, 1);
  advance(1);
  assert.equal(timers.size, 0);
});

test('expiration during publication clears the late invitation without reopening the round', async () => {
  let release;
  const posted = new Promise(resolve => { release = resolve; });
  const edits = [];
  const { handle, advance, events, timers } = timedGame((path, options) => {
    if (options.method === 'POST') return posted;
    edits.push({ path, body: options.body });
  });
  const reply = choose(handle, challenge('a', 'challenge', '2'), 1);
  const publishing = reply.afterResponse();
  advance(15_000);
  assert.equal(edits.length, 1);
  release({ id: '99' });
  await publishing;
  assert.deepEqual(events, ['challengeCreated', 'challengeExpired']);
  assert.equal(timers.size, 0);
  assert.equal(edits.length, 2);
  assert.ok(edits[1].path.endsWith('/99'));
  for (const { body } of edits) {
    assert.match(body.content, /expired/);
    assert.deepEqual(body.components, []);
  }
  assert.match(handle(click('1', controlOf(reply))).response.data.content, /no longer active/);
});

test('withdrawal during publication clears the eventual public message', async () => {
  let release;
  const posted = new Promise(resolve => { release = resolve; });
  const edits = [];
  const { handle } = timedGame((path, options) => options.method === 'POST' ? posted : edits.push(path));
  const reply = choose(handle, challenge('a', 'challenge', '2'), 1);
  const publishing = reply.afterResponse();
  const withdrawn = handle(click('1', controlOf(reply))).afterResponse();
  release({ id: '99' });
  await Promise.all([publishing, withdrawn]);
  assert.deepEqual(edits, ['webhooks/bot/synthetic/messages/99']);
});

test('publication failure closes the round and clears the private control', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const edits = [];
  const { handle, timers, events, advance } = timedGame(async (path, options) => {
    if (options.method === 'POST') throw new Error('private details');
    edits.push(options.body);
  });
  const reply = choose(handle, challenge('a', 'challenge', '2'), 0);
  await reply.afterResponse();
  advance(15_000);
  assert.deepEqual(events, ['challengeCreated', 'timerCancelled', 'challengeAborted']);
  assert.equal(edits.length, 1);
  assert.equal(timers.size, 0);
  assert.deepEqual(edits[0].components, []);
  assert.match(edits[0].content, /Could not send/);
  assert.doesNotMatch(log.mock.calls[0].arguments[0], /private details|synthetic/);
});

for (const terminal of ['withdrawal', 'expiration']) {
  test(`a publication failure after ${terminal} cannot overwrite that outcome`, async t => {
    t.mock.method(console, 'error', () => {});
    let rejectPost;
    const posted = new Promise((_, reject) => { rejectPost = reject; });
    const edits = [];
    const { handle, advance, events, timers } = timedGame((path, options) => {
      if (options.method === 'POST') return posted;
      edits.push(options.body.content);
    });
    const reply = choose(handle, challenge('a', 'challenge', '2'), 0);
    const publishing = reply.afterResponse();
    const withdraw = terminal === 'withdrawal';
    const cleanup = withdraw ? handle(click('1', controlOf(reply))).afterResponse() : advance(15_000);
    rejectPost(new Error('publication failed'));
    await Promise.all([publishing, cleanup]);
    assert.equal(timers.size, 0);
    assert.deepEqual(edits, withdraw ? [] : ['Challenge expired.']);
    assert.deepEqual(events, withdraw
      ? ['challengeCreated', 'timerCancelled', 'challengeCancelled']
      : ['challengeCreated', 'challengeExpired']);
  });
}

test('failed rematch publication directs the challenger to a new round without retrying', async t => {
  t.mock.method(console, 'error', () => {});
  const edits = [];
  let posts = 0;
  const { handle, timers, events } = timedGame(async (path, options) => {
    if (options.method === 'POST') {
      if (++posts === 1) return { id: '42' };
      throw new Error('publication failed');
    }
    edits.push(options.body);
  });
  const initial = choose(handle, challenge('a', 'challenge', '2'), 0);
  await initial.afterResponse();
  const result = handle(click('2', { type: 2, custom_id: 'play:a:1' }));
  await result.afterResponse();
  edits.length = 0;
  const rematch = controlOf(result);
  const picker = handle(click('2', rematch));
  const confirmation = handle(click('2', controlOf(picker)));
  await confirmation.afterResponse();
  assert.equal(posts, 2);
  assert.equal(timers.size, 0);
  assert.deepEqual(events.slice(-3), ['challengeCreated', 'timerCancelled', 'challengeAborted']);
  assert.equal(edits.length, 2);
  assert.deepEqual(edits.find(body => !body.content), { components: [] });
  const failure = edits.find(body => body.content);
  assert.match(failure.content, /Could not send the rematch.*\/challenge/);
  assert.deepEqual(failure.components, []);
  assert.match(handle(click('1', rematch)).response.data.content, /no longer available/);
  assert.match(handle(click('2', controlOf(confirmation))).response.data.content, /no longer active/);
});

test('failed expiration edits log safely and never reactivate a challenge', async t => {
  const log = t.mock.method(console, 'warn', () => {});
  const { handle, advance } = timedGame(async (path, options) => {
    if (options.method === 'POST') return { id: '42' };
    throw new Error('private details');
  });
  const reply = choose(handle, challenge('a', 'challenge', '2'), 0);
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
    if (options.method === 'POST') return { id: '42' };
    throw new Error('private details');
  });
  const invite = choose(handle, challenge('a', 'challenge', '2'), 0);
  await invite.afterResponse();
  const play = click('2', { type: 2, custom_id: 'play:a:0' });
  const result = handle(play);
  await result.afterResponse();
  assert.match(result.response.data.content, /🤝 \*\*It's a draw!\*\*$/);
  assert.deepEqual([...timers.values()], [300_000]);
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
  assert.match(handle(interaction).response.data.content, /🤝 \*\*It's a draw!\*\*$/);
});

test('a second strategy drives private and public choices and simultaneous matches', async () => {
  const registry = new Map(games);
  registry.set('duel', {
    name: 'Duel', moves: ['high', 'low'],
    resolve: () => ({ winner: 0, verb: 'beats' }),
  });
  const { invite, handle } = session(registry);
  const duel = await invite('a', 'duel', 'high');
  const rps = await invite('b', 'challenge', 'rock');
  const picker = handle(challenge('c', 'duel')).response.data.components[0].components;
  assert.deepEqual(picker.map(b => b.label), ['High', 'Low', 'Cancel']);
  assert.deepEqual(duel.buttons.slice(0, 2).map(b => b.label), ['High', 'Low']);
  assert.match(handle(click('2', rps.buttons[0])).response.data.content, /🤝 \*\*It's a draw!\*\*$/);
  assert.match(handle(click('2', duel.buttons[1])).response.data.content, /High beats low/);
});

test('registration exposes only the optional opponent and a user context command', () => {
  const [slash, context, ...extra] = buildCommands(games);
  assert.equal(slash.name, 'challenge');
  assert.equal(slash.type, 1);
  assert.deepEqual(slash.options.map(o => [o.name, o.type, o.required]), [['opponent', 6, false]]);
  assert.equal(context.name, 'Challenge to Rock Paper Scissors');
  assert.equal(context.type, 2);
  assert.equal(context.options, undefined);
  assert.equal(context.description, undefined);
  assert.deepEqual(extra, []);
  assert.deepEqual(buildCommands(new Map()), []);
});

function contextChallenge(target) {
  const command = challenge('a', 'challenge', target);
  const { name, type } = buildCommands(games)[1];
  command.data = { name, type, target_id: target, resolved: command.data.resolved };
  return command;
}

test('user context and slash commands open identical private controls for the same opponent', async () => {
  const { handle, calls, advance, timers } = session();
  const picker = handle(contextChallenge('2'));
  assert.deepEqual(picker, session().handle(challenge('a', 'challenge', '2')));
  assert.equal(picker.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  assert.match(picker.response.data.content, /<@2>/);
  const buttons = picker.response.data.components[0].components;
  assert.deepEqual(buttons.map(b => b.emoji?.name ?? b.label), ['🪨', '📄', '✂️', 'Cancel']);
  advance(60_000);
  assert.equal(calls.length, 0);
  const reply = handle(click('1', buttons[2]));
  assert.equal(reply.response.type, InteractionResponseType.UPDATE_MESSAGE);
  assert.match(reply.response.data.content, /Scissors/);
  assert.equal(calls.length, 0);
  await reply.afterResponse();
  assert.equal(calls[0].path, 'webhooks/bot/synthetic');
  assert.deepEqual(calls[0].body.allowed_mentions.users, ['2']);
  assert.deepEqual([...timers.values()], [75_000]);
  advance(15_000);
  assert.equal(calls[1].path, 'webhooks/bot/synthetic/messages/@original');
});

test('context targets respect the same opponent restrictions and bot shortcut', () => {
  const { handle, timers } = session();
  assert.match(handle(contextChallenge()).response.data.content, /couldn't be found/);
  assert.match(handle(contextChallenge('1')).response.data.content, /challenge yourself/);
  const otherBot = contextChallenge('2');
  otherBot.data.resolved.users['2'].bot = true;
  assert.match(handle(otherBot).response.data.content, /another bot/);
  assert.equal(timers.size, 0);
  assert.match(handle(contextChallenge('bot')).response.data.content, /the bot/);
  assert.match(session(games, true).handle(contextChallenge('1')).response.data.content, /<@1>/);
});

for (const opponent of [undefined, '2']) {
  test(`only the challenger can cancel a private picker against ${opponent ?? 'the bot'}`, () => {
    const { handle, timers, advance, calls } = session();
    const buttons = handle(challenge('a', 'challenge', opponent)).response.data.components[0].components;
    for (const control of [buttons[0], buttons[3]]) {
      assert.match(handle(click('3', control)).response.data.content, /Only the challenger/);
    }
    const cancelled = handle(click('1', buttons[3]));
    assert.equal(cancelled.response.type, InteractionResponseType.UPDATE_MESSAGE);
    assert.deepEqual(cancelled.response.data.components, []);
    assert.equal(cancelled.afterResponse, undefined);
    assert.equal(timers.size, 0);
    assert.match(handle(click('1', buttons[1])).response.data.content, /no longer active/);
    advance(300_000);
    assert.equal(calls.length, 0);
  });

  test(`a picker against ${opponent ?? 'the bot'} accepts exactly one valid move`, async () => {
    const { handle, calls } = session();
    const buttons = handle(challenge('a', 'challenge', opponent)).response.data.components[0].components;
    const invalid = click('1', { type: 2, custom_id: 'pick:a:99' });
    assert.match(handle(invalid).response.data.content, /Invalid move/);
    const first = handle(click('1', buttons[0]));
    for (const button of buttons) {
      const stale = handle(click('1', button));
      assert.equal(stale.response.data.flags, InteractionResponseFlags.EPHEMERAL);
      assert.equal(stale.afterResponse, undefined);
    }
    await first.afterResponse?.();
    assert.equal(calls.length, opponent ? 1 : 0);
  });
}

test('abandoned prompts expire privately without opening a match', () => {
  const { handle, advance, timers, calls } = session();
  const picker = handle(contextChallenge('2'));
  advance(300_000);
  assert.equal(timers.size, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].path, 'webhooks/bot/original/messages/@original');
  assert.deepEqual(calls[0].body.components, []);
  assert.match(handle(click('1', controlOf(picker))).response.data.content, /no longer active/);
});

test('Play Again and Back reuse the private message and only a move starts another game', () => {
  const rolls = [0, 0.5];
  const handle = createHandler(games, createMatches(() => rolls.shift()), 'bot');
  const first = choose(handle, challenge('a', 'challenge'), 0);
  const replay = handle(click('1', controlOf(first)));
  const buttons = replay.response.data.components[0].components;
  assert.deepEqual(buttons.map(b => b.emoji.name), ['🪨', '📄', '✂️', '↩️']);
  assert.equal(buttons[3].label, 'Back');
  const restored = handle(click('1', buttons[3]));
  assert.equal(restored.response.data.content, first.response.data.content);
  assert.equal(controlOf(restored).label, 'Play Again');
  assert.notEqual(controlOf(restored).custom_id, controlOf(first).custom_id);
  assert.deepEqual(rolls, [0.5]);

  const next = handle(click('1', controlOf(restored)));
  const second = handle(click('1', controlOf(next)));
  assert.match(second.response.data.content, /The bot wins!.*Paper covers rock/);
  assert.equal(rolls.length, 0);
  const thirdPicker = handle(click('1', controlOf(second)));
  const latest = handle(click('1', thirdPicker.response.data.components[0].components[3]));
  assert.equal(latest.response.data.content, second.response.data.content);
  for (const reply of [first, replay, restored, next, second, thirdPicker, latest]) {
    assert.equal(reply.response.type, InteractionResponseType.UPDATE_MESSAGE);
    assert.equal(reply.afterResponse, undefined);
  }
});

test('replay controls reject other users, wrong actions, stale clicks and restarts', () => {
  const { handle, calls, timers } = session();
  const again = controlOf(choose(handle, challenge('a', 'challenge'), 1));
  const wrong = { ...again, custom_id: again.custom_id.replace('again:', 'pick:') + ':0' };
  const rejected = reply => {
    assert.equal(reply.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(reply.afterResponse, undefined);
  };
  rejected(handle(click('2', again)));
  rejected(handle(click('1', wrong)));
  rejected(session().handle(click('1', again)));
  const replay = handle(click('1', again));
  rejected(handle(click('1', again)));
  const [move, , , back] = replay.response.data.components[0].components;
  rejected(handle(click('2', back)));
  rejected(handle(click('2', move)));
  rejected(handle(click('1', { ...back, custom_id: back.custom_id.replace('back:', 'cancel:') })));
  const result = handle(click('1', move));
  assert.equal(controlOf(result).label, 'Play Again');
  rejected(handle(click('1', move)));
  rejected(handle(click('1', back)));
  assert.equal(timers.size, 1);
  assert.equal(calls.length, 0);
});

for (const screen of ['result', 'picker', 'back']) {
  test(`five minutes of inactivity on the replay ${screen} keeps the last result without controls`, () => {
    const { handle, advance, calls, timers } = session();
    const result = choose(handle, challenge('a', 'challenge'), 2);
    let current = result;
    if (screen !== 'result') {
      advance(299_999);
      current = handle(click('1', controlOf(result)));
    }
    if (screen === 'back') {
      advance(299_999);
      current = handle(click('1', current.response.data.components[0].components[3]));
    }
    advance(299_999);
    assert.equal(calls.length, 0);
    assert.equal(timers.size, 1);
    advance(1);
    assert.equal(timers.size, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'PATCH');
    assert.equal(calls[0].path, 'webhooks/bot/synthetic/messages/@original');
    assert.equal(calls[0].body.content, result.response.data.content);
    assert.deepEqual(calls[0].body.components, []);
    assert.match(handle(click('1', controlOf(current))).response.data.content, /no longer active/);
  });
}

test('a click at the replay deadline closes the result even if the timer is delayed', () => {
  let time = 0;
  const callbacks = [];
  const handle = createHandler(games, createMatches(), 'bot', assert.fail, undefined, {
    now: () => time,
    schedule(callback) {
      callbacks.push(callback);
      return () => {};
    },
  });
  const result = choose(handle, challenge('a', 'challenge'), 0);
  time = 300_000;
  const expired = handle(click('1', controlOf(result)));
  assert.equal(expired.response.type, InteractionResponseType.UPDATE_MESSAGE);
  assert.equal(expired.response.data.content, result.response.data.content);
  assert.deepEqual(expired.response.data.components, []);
  for (const callback of callbacks) assert.equal(callback(), undefined);
  assert.match(handle(click('1', controlOf(result))).response.data.content, /no longer active/);
});

async function completedGame(self = false) {
  const game = session(games, self);
  const { buttons } = await game.invite();
  const finish = click(self ? '1' : '2', buttons[1]);
  finish.token = 'finish';
  const result = game.handle(finish);
  await result.afterResponse();
  assert.match(result.response.data.content, /🤝 \*\*It's a draw!\*\*$/);
  game.calls.length = 0;
  return { ...game, rematch: controlOf(result) };
}

for (const [player, opponent] of [['1', '2'], ['2', '1'], ['1', '1']]) {
  test(`player ${player} can challenge ${opponent} again after a draw`, async () => {
    const { handle, rematch, calls, timers } = await completedGame(player === opponent);
    const request = click(player, rematch);
    const picker = handle(request);
    assert.equal(picker.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.ok(picker.response.data.content.includes(`<@${opponent}>`));
    const confirmation = handle(click(player, controlOf(picker)));
    assert.equal(confirmation.response.type, InteractionResponseType.UPDATE_MESSAGE);
    assert.equal(controlOf(confirmation).label, 'Withdraw Challenge');
    assert.deepEqual([...timers.values()], [15_000]);
    assert.equal(calls.length, 0);
    await confirmation.afterResponse();
    const post = calls.find(c => c.method === 'POST');
    assert.deepEqual(post.body.allowed_mentions.users, [opponent]);
    assert.ok(post.body.content.includes(`<@${player}> has challenged <@${opponent}> to a rematch!`));
    assert.doesNotMatch(post.body.content, /Your move|🪨/);
    const patch = calls.find(c => c.method === 'PATCH');
    assert.equal(patch.path, 'webhooks/bot/finish/messages/@original');
    assert.deepEqual(patch.body, { components: [] });
    const play = post.body.components[0].components[1];
    assert.equal(play.custom_id, `play:${request.id}:1`);
    const result = handle(click(opponent, play));
    assert.match(result.response.data.content, /Paper covers rock/);
    assert.equal(controlOf(result).label, 'Rematch');
    assert.notEqual(controlOf(result).custom_id, rematch.custom_id);
  });
}

test('rematch permissions, malformed moves and cancellation leave the offer available', async () => {
  const { handle, calls, rematch, timers } = await completedGame();
  const denied = handle(click('3', rematch));
  assert.equal(denied.response.data.flags, InteractionResponseFlags.EPHEMERAL);
  assert.match(denied.response.data.content, /original players/);
  const picker = handle(click('2', rematch));
  const [move, , , cancel] = picker.response.data.components[0].components;
  assert.match(handle(click('1', move)).response.data.content, /Only the challenger/);
  assert.match(handle(click('2', { ...move, custom_id: move.custom_id + '9' })).response.data.content, /Invalid/);
  assert.match(handle(click('2', cancel)).response.data.content, /cancelled/);
  assert.equal(controlOf(handle(click('1', rematch))).emoji.name, '🪨');
  assert.equal(calls.length, 0);
  assert.equal(timers.size, 1);
  assert.match(session().handle(click('1', rematch)).response.data.content, /no longer available/);
});

test('competing rematch submissions publish once and clear the other private picker', async () => {
  const { handle, calls, rematch } = await completedGame();
  const first = handle({ ...click('1', rematch), token: 'first' });
  const second = handle(click('2', rematch));
  const winningClick = click('2', controlOf(second));
  const accepted = handle(winningClick);
  for (const stale of [winningClick, click('1', controlOf(first)), click('1', rematch)]) {
    const denied = handle(stale);
    assert.equal(denied.response.data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.equal(denied.afterResponse, undefined);
  }
  await accepted.afterResponse();
  assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  const patch = calls.find(c => c.path === 'webhooks/bot/first/messages/@original');
  assert.match(patch.body.content, /already been initiated/);
  assert.deepEqual(patch.body.components, []);
});

test('reopening a private rematch picker invalidates the older selection', async () => {
  const { handle, calls, rematch } = await completedGame();
  const first = handle(click('1', rematch));
  const latest = handle(click('1', rematch));
  await latest.afterResponse();
  assert.match(calls[0].body.content, /latest/);
  assert.match(handle(click('1', controlOf(first))).response.data.content, /no longer active/);
  assert.equal(controlOf(handle(click('1', controlOf(latest)))).label, 'Withdraw Challenge');
});

test('late pickers share the result deadline and expiration preserves the public result', async () => {
  const { handle, rematch, advance, timers, calls } = await completedGame();
  advance(299_999);
  const picker = handle(click('1', rematch));
  assert.equal(timers.size, 1);
  advance(1);
  assert.equal(timers.size, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body, { components: [] });
  assert.match(calls[1].body.content, /expired/);
  assert.match(handle(click('1', rematch)).response.data.content, /no longer available/);
  assert.match(handle(click('1', controlOf(picker))).response.data.content, /no longer active/);
});

for (const action of ['decline', 'withdraw', 'expire']) {
  test(`rematch challenges can ${action} without offering another rematch`, async () => {
    const { handle, rematch, advance, calls, timers } = await completedGame();
    const picker = handle(click('2', rematch));
    const confirmation = handle(click('2', controlOf(picker)));
    await confirmation.afterResponse();
    const decline = calls.find(c => c.method === 'POST').body.components[0].components[3];
    calls.length = 0;
    if (action === 'expire') {
      advance(15_000);
      await Promise.resolve();
      assert.equal(calls.length, 2);
    } else {
      const reply = handle(action === 'withdraw' ? click('2', controlOf(confirmation)) : click('1', decline));
      assert.deepEqual(reply.response.data.components, []);
      await reply.afterResponse();
      assert.equal(calls.length, 1);
    }
    assert.equal(timers.size, 0);
    for (const call of calls) assert.deepEqual(call.body.components, []);
    assert.match(handle(click('1', rematch)).response.data.content, /no longer available/);
  });
}

test('malformed successful invitation JSON aborts the round and logs only approved fields', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const methods = [];
  const request = createDiscordRequest((_, { method }) => {
    methods.push(method);
    return method === 'POST' ? new Response('private malformed response') : new Response(null, { status: 204 });
  });
  const { handle, timers, events } = timedGame(request);
  const reply = choose(handle, challenge('a', 'challenge', '2'), 0);
  await reply.afterResponse();
  assert.deepEqual(methods, ['POST', 'PATCH']);
  assert.equal(timers.size, 0);
  assert.deepEqual(events, ['challengeCreated', 'timerCancelled', 'challengeAborted']);
  assert.equal(log.mock.callCount(), 1);
  const [line] = log.mock.calls[0].arguments;
  assert.doesNotMatch(line, /private|synthetic|webhooks/);
  const entry = JSON.parse(line);
  assert.equal(entry.operation, 'publishInvitation');
  assert.equal(entry.kind, 'invalidResponse');
  assert.equal(entry.status, 200);
});
