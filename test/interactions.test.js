import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionResponseFlags, InteractionType } from 'discord-interactions';
import { games } from '../src/games/index.js';
import { createMatches } from '../src/matches.js';
import { buildCommands } from '../src/discord/commands.js';
import { createHandler } from '../src/discord/interactions.js';

function challenge(id, name, move, opponent) {
  const options = [{ name: 'object', value: move }];
  if (opponent) options.push({ name: 'opponent', value: opponent });
  return {
    type: InteractionType.APPLICATION_COMMAND, id, member: { user: { id: '1' } },
    data: { name, options },
  };
}

function click(user, control, move) {
  return {
    type: InteractionType.MESSAGE_COMPONENT, user: { id: user },
    data: { custom_id: control.custom_id, values: [move] },
  };
}

const controlOf = reply => reply.response.data.components[0].components[0];

test('omitting the opponent or selecting the app plays the bot', () => {
  const handle = createHandler(games, createMatches(() => 0), 'bot');
  for (const opponent of [undefined, 'bot']) {
    const reply = handle(challenge('a', 'challenge', 'paper', opponent));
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
