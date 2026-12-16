import test from 'node:test';
import assert from 'node:assert/strict';
import { createRematch } from '../src/replays.js';

function setup() {
  let time = 0;
  const timers = new Map();
  const events = [];
  const offer = createRematch('a', 'b', {
    now: () => time,
    schedule(callback, delay) {
      timers.set(callback, delay);
      return () => timers.delete(callback);
    },
    onExpire: () => events.push('expired'),
  });
  return { offer, timers, events, advance: ms => { time += ms; } };
}

test('only a participant can claim a rematch and the first claim cancels expiry', () => {
  const { offer, timers, events, advance } = setup();
  const [callback] = timers.keys();
  assert.ok(offer.claim('spectator').error);
  assert.deepEqual(offer.opponentFor('a'), { opponent: 'b' });
  assert.deepEqual(offer.opponentFor('b'), { opponent: 'a' });
  advance(299_999);
  assert.deepEqual(offer.claim('b'), { opponent: 'a' });
  assert.ok(offer.claim('a').error);
  assert.ok(offer.claim('b').error);
  assert.equal(timers.size, 0);
  callback();
  assert.deepEqual(events, []);
});

test('a delayed timer cannot extend the deadline or expire a rematch twice', () => {
  const { offer, timers, events, advance } = setup();
  const [callback] = timers.keys();
  advance(300_000);
  assert.ok(offer.claim('a').error);
  assert.ok(offer.opponentFor('b').error);
  callback();
  assert.deepEqual(events, ['expired']);
  assert.equal(timers.size, 0);
});

test('an early timer only reschedules the time remaining', () => {
  const { timers, events, advance } = setup();
  const [callback] = timers.keys();
  advance(299_999.5);
  timers.delete(callback);
  callback();
  assert.deepEqual([...timers.values()], [1]);
  assert.deepEqual(events, []);
  advance(1);
  const [finish] = timers.keys();
  finish();
  assert.deepEqual(events, ['expired']);
  assert.equal(timers.size, 0);
});
