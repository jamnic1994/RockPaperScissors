import test from 'node:test';
import assert from 'node:assert/strict';
import { games } from '../src/games/index.js';
import { createMatches } from '../src/matches.js';

const game = games.get('challenge');

test('only successful transitions emit lifecycle events, without match details', () => {
  const calls = [];
  const matches = createMatches(() => 0, { debug: (...args) => calls.push(args) });
  matches.start('solo', game, '1', 'rock');
  matches.start('invalid', game, '1', 'rock', '1');
  matches.start('a', game, '1', 'rock', '2');
  matches.finish('a', '3', 'rock');
  matches.finish('a', '2', 'invalid');
  matches.finish('a', '2', 'paper');
  matches.finish('a', '2', 'paper');
  assert.deepEqual(calls, [
    ['botMatchCompleted'], ['challengeCreated'],
    ['moveSubmitted'], ['timerCancelled'], ['matchCompleted'],
  ]);
});

test('timer and late-click expiration each emit one event and no completion', () => {
  let time = 0;
  const timers = [];
  const events = [];
  const matches = createMatches(Math.random, {
    now: () => time,
    debug: event => events.push(event),
    schedule(callback) {
      timers.push(callback);
      return () => {};
    },
  });
  matches.start('a', game, '1', 'paper', '2');
  matches.start('b', game, '1', 'paper', '2');
  time = 300_000;
  timers[0]();
  matches.finish('b', '2', 'rock');
  timers[1]();
  assert.deepEqual(events, [
    'challengeCreated', 'challengeCreated', 'challengeExpired', 'challengeExpired',
  ]);
});

test('self-challenges are disabled by default and explicit false never schedules a match', () => {
  for (const allowSelfChallenges of [undefined, false, 'false']) {
    const matches = createMatches(Math.random, {
      allowSelfChallenges,
      schedule: () => assert.fail('Rejected challenges must not schedule expiration'),
    });
    const result = matches.start('a', game, '1', 'rock', '1');
    assert.match(result.error, /challenge yourself/);
    assert.match(matches.cancel('a', '1').error, /no longer active/);
  }
});

test('enabled self-challenges share the normal deadline', () => {
  let time = 0;
  const matches = createMatches(Math.random, { allowSelfChallenges: true, now: () => time });
  matches.start('a', game, '1', 'rock', '1');
  time = 300_000;
  assert.match(matches.finish('a', '1', 'rock').error, /expired/);
});

test('invalid self-challenge settings fail at startup', () => {
  for (const allowSelfChallenges of ['', 'TRUE', 'yes', '0', '1', null]) {
    assert.throws(() => createMatches(Math.random, { allowSelfChallenges }), /ALLOW_SELF_CHALLENGES/);
  }
});

test('the default deadline is five minutes from creation', () => {
  let time = 500;
  const matches = createMatches(Math.random, { now: () => time });
  matches.start('a', game, '1', 'rock', '2');
  matches.start('b', game, '1', 'rock', '2');

  time += 299_999;
  assert.deepEqual(matches.finish('a', '2', 'rock').outcome, { winner: null });
  time += 1;
  assert.match(matches.decline('b', '2').error, /expired/);
  assert.equal(matches.removeExpired(), 0);
});

test('wall-clock changes cannot shorten or extend the enforced deadline', () => {
  let time = 123.5;
  let wall = 1_700_000_000_999;
  const matches = createMatches(Math.random, {
    now: () => time, wallNow: () => wall, timeoutSeconds: 15,
  });
  const round = matches.start('a', game, '1', 'rock', '2');
  matches.start('b', game, '1', 'paper', '2');
  assert.equal(round.deadlineUnixMs, wall + 15_000);
  wall += 60_000;
  time += 14_999;
  assert.equal(matches.finish('a', '2', 'rock').outcome.winner, null);
  wall -= 120_000;
  time += 1;
  assert.match(matches.finish('b', '2', 'paper').error, /expired/);
});

test('an unauthorised click does not extend the deadline', () => {
  let time = 0;
  const matches = createMatches(Math.random, { timeoutSeconds: '2', now: () => time });
  matches.start('a', game, '1', 'paper', '2');
  time = 1999;
  assert.match(matches.cancel('a', '2').error, /challenger/);
  time = 2000;
  assert.match(matches.finish('a', '2', 'rock').error, /expired/);
  assert.equal(matches.removeExpired(), 0);
});

test('cleanup removes old invitations while preserving newer rounds', () => {
  let time = 0;
  const matches = createMatches(Math.random, { timeoutSeconds: 1, now: () => time });
  matches.start('a', game, '1', 'rock', '2');
  matches.start('b', game, '1', 'rock', '2');
  time = 500;
  matches.start('c', game, '1', 'rock', '2');

  time = 1000;
  assert.equal(matches.removeExpired(), 2);
  assert.equal(matches.removeExpired(), 0);
  assert.match(matches.cancel('a', '1').error, /no longer active/);
  assert.match(matches.finish('b', '2', 'paper').error, /no longer active/);
  assert.equal(matches.finish('c', '2', 'paper').outcome.winner, 1);
});

test('invalid timeout configuration fails at startup', () => {
  for (const timeoutSeconds of ['', '0', '-1', '1.5', '30s', 'Infinity', '841', '9007199254740991']) {
    assert.throws(() => createMatches(Math.random, { timeoutSeconds }), /CHALLENGE_TIMEOUT_SECONDS/);
  }
});

for (const [action, actor, denied, event] of [
  ['decline', '2', '1', 'challengeDeclined'],
  ['cancel', '1', '2', 'challengeCancelled'],
  ['abort', '1', '2', 'challengeAborted'],
]) {
  test(`${action} checks roles and ends the match exactly once`, () => {
    const events = [];
    let timer;
    let cancelled = 0;
    const matches = createMatches(Math.random, {
      debug: name => events.push(name),
      schedule(callback) {
        timer = callback;
        return () => cancelled++;
      },
    });
    matches.start('a', game, '1', 'rock', '2', () => assert.fail('Unexpected expiration'));
    for (const user of [denied, '3']) assert.ok(matches[action]('a', user).error);
    assert.equal(cancelled, 0);
    assert.deepEqual(matches[action]('a', actor), { player: '1', opponent: '2' });
    timer();
    assert.equal(cancelled, 1);
    assert.ok(matches.cancel('a', '1').error);
    assert.ok(matches.abort('a', '1').error);
    assert.ok(matches.decline('a', '2').error);
    assert.ok(matches.finish('a', '2', 'rock').error);
    assert.deepEqual(events, ['challengeCreated', 'timerCancelled', event]);
  });

  test(`${action} loses at the exact deadline`, () => {
    let time = 0;
    const matches = createMatches(Math.random, { now: () => time });
    matches.start('a', game, '1', 'rock', '2');
    time = 300_000;
    assert.match(matches[action]('a', actor).error, /expired/);
  });
}
