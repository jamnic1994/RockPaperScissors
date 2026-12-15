import test from 'node:test';
import assert from 'node:assert/strict';
import { games } from '../src/games/index.js';

const game = games.get('challenge');
for (const move of game.moves) {
  test(`${move} draws against itself`, () => {
    assert.deepEqual(game.resolve(move, move), { winner: null });
  });
}

for (const [winner, loser, verb] of [
  ['rock', 'scissors', 'crushes'],
  ['paper', 'rock', 'covers'],
  ['scissors', 'paper', 'cuts'],
]) {
  test(`${winner} ${verb} ${loser} in either order`, () => {
    assert.deepEqual(game.resolve(winner, loser), { winner: 0, verb });
    assert.deepEqual(game.resolve(loser, winner), { winner: 1, verb });
  });
}

test('unknown moves cannot score as draws', () => {
  assert.throws(() => game.resolve('rock', 'invalid'), RangeError);
});
