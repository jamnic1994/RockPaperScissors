export function createMatches(random = Math.random) {
  // The original command ID keeps concurrent rounds between the same players separate.
  const pending = new Map();

  function start(id, game, player, move, opponent) {
    if (!game.moves.includes(move)) throw new RangeError('Unknown move');
    if (opponent) {
      pending.set(id, { game, player, move, opponent });
      return;
    }
    const moveIndex = Math.floor(random() * game.moves.length);
    const botMove = game.moves[moveIndex];
    return { botMove, outcome: game.resolve(move, botMove) };
  }

  // Each component click is a separate interaction, so both steps must check the player.
  function lookupForOpponent(id, user) {
    const match = pending.get(id);
    if (!match) return { error: 'This challenge is no longer active.' };
    if (match.opponent !== user) return { error: 'Only the challenged player can respond.' };
    return { match };
  }

  function accept(id, user) {
    const { match, error } = lookupForOpponent(id, user);
    if (error) return { error };
    if (match.accepted) return { error: 'You already accepted this challenge.' };
    match.accepted = true;
    return { moves: match.game.moves };
  }

  function finish(id, user, move) {
    const { match, error } = lookupForOpponent(id, user);
    if (error) return { error };
    if (!match.accepted) return { error: 'Accept the challenge first.' };
    if (!match.game.moves.includes(move)) return { error: 'Invalid move.' };
    const outcome = match.game.resolve(match.move, move);
    // A repeated selection must not publish a second result.
    pending.delete(id);
    return { player: match.player, firstMove: match.move, outcome };
  }

  return { start, accept, finish };
}
