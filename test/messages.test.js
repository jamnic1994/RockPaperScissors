import test from 'node:test';
import assert from 'node:assert/strict';
import * as messages from '../src/discord/messages.js';

const game = { name: 'Rock Paper Scissors' };
const deadline = 1700000000;

test('move prompts distinguish the bot from a selected player', () => {
  assert.equal(messages.movePrompt(game), '🎮 **Rock Paper Scissors** vs the bot\nChoose your move.');
  assert.equal(messages.movePrompt(game, '22'), '🎮 **Rock Paper Scissors** vs <@22>\nChoose your move.');
});

test('the private confirmation includes the move and relative deadline', () => {
  assert.equal(messages.confirmation('22', 'rock', deadline), [
    '**Challenge sent to <@22>**',
    'Your move: 🪨 **Rock**',
    '⏳ Expires <t:1700000000:R>',
  ].join('\n'));
});

for (const [rematch, announcement] of [
  [false, '<@11> has challenged <@22>!'],
  [true, '<@11> has challenged <@22> to a rematch!'],
]) {
  test(`public ${rematch ? 'rematch' : 'challenge'} invitation omits the chosen move`, () => {
    assert.equal(messages.invitation(game, '11', '22', deadline, rematch), [
      '🎮 **Rock Paper Scissors**',
      announcement,
      'Choose a move to play or ❌ to decline.',
      '⏳ Expires <t:1700000000:R>',
    ].join('\n'));
  });
}

for (const [botMove, choice, outcome, summary] of [
  ['scissors', '✂️ **Scissors**', { winner: 0, verb: 'crushes' }, '🏆 **You win!** Rock crushes scissors.'],
  ['paper', '📄 **Paper**', { winner: 1, verb: 'covers' }, '🤖 **The bot wins!** Paper covers rock.'],
  ['rock', '🪨 **Rock**', { winner: null }, "🤝 **It's a draw!**"],
]) {
  test(`private result when the bot plays ${botMove} against rock`, () => {
    assert.equal(messages.botResult(game, 'rock', { botMove, outcome }), [
      '🎮 **Rock Paper Scissors**', '',
      'You chose 🪨 **Rock**.',
      `The bot chose ${choice}.`, '', summary,
    ].join('\n'));
  });
}

test('multiplayer results preserve move order and identify the winning opponent', () => {
  const result = messages.multiplayerResult(['11', '22'], ['paper', 'scissors'], { winner: 1, verb: 'cuts' });
  assert.equal(result, [
    '<@11> chose 📄 **Paper**.',
    '<@22> chose ✂️ **Scissors**.', '',
    '🏆 **<@22> wins!** Scissors cuts paper.',
  ].join('\n'));
});

test('a second strategy can supply its own verb and moves without icons', () => {
  const result = messages.multiplayerResult(['11', '22'], ['high', 'low'], { winner: 0, verb: 'beats' });
  assert.equal(result, '<@11> chose **High**.\n<@22> chose **Low**.\n\n🏆 **<@11> wins!** High beats low.');
});

test('a multiplayer draw omits the winner and verb', () => {
  const result = messages.multiplayerResult(['11', '22'], ['rock', 'rock'], { winner: null });
  assert.equal(result, "<@11> chose 🪨 **Rock**.\n<@22> chose 🪨 **Rock**.\n\n🤝 **It's a draw!**");
});

test('terminal messages distinguish the challenger from the invited player', () => {
  assert.deepEqual(messages.withdrawn('11', '22'), {
    publicText: '<@11> withdrew their challenge to <@22>.',
    privateText: 'Challenge withdrawn.',
  });
  assert.deepEqual(messages.declined('11', '22'), {
    publicText: '<@22> declined the challenge from <@11>.',
    privateText: 'Challenge declined.',
  });
  assert.deepEqual(messages.expired('11', '22'), {
    publicText: 'Challenge expired. <@22> did not respond to <@11> in time.',
    privateText: 'Challenge expired.',
  });
});
