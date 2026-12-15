function scheduleExpiration(callback, delay) {
  const timer = setTimeout(callback, delay);
  timer.unref();
  return () => clearTimeout(timer);
}

export function createMatches(random = Math.random, {
  timeoutSeconds = 300,
  allowSelfChallenges = false,
  now = () => performance.now(),
  schedule = scheduleExpiration,
} = {}) {
  // Environment values are strings, including the truthy string 'false'.
  if (![true, false, 'true', 'false'].includes(allowSelfChallenges)) {
    throw new RangeError('ALLOW_SELF_CHALLENGES must be true or false.');
  }
  const selfChallengesEnabled = allowSelfChallenges === true || allowSelfChallenges === 'true';

  const timeoutMs = Number(timeoutSeconds) * 1000;
  // Leave a minute for delivery before Discord's 15-minute interaction window closes.
  if (!/^\d+$/.test(timeoutSeconds) || timeoutMs < 1000 || timeoutMs > 840_000) {
    throw new RangeError('CHALLENGE_TIMEOUT_SECONDS must be a whole number from 1 to 840.');
  }

  // The original command ID keeps concurrent rounds between the same players separate.
  const pending = new Map();

  function expire(id, match) {
    if (pending.get(id) !== match) return;
    pending.delete(id);
    match.cancel();
    match.onExpire?.();
  }

  function start(id, game, player, move, opponent, onExpire) {
    if (!game.moves.includes(move)) throw new RangeError('Unknown move');
    if (opponent) {
      if (opponent === player && !selfChallengesEnabled) {
        return { error: "You can't challenge yourself. Choose another player or leave the opponent empty to play against me." };
      }

      // Acceptance shares the invitation's deadline so an unfinished menu also expires.
      pending.get(id)?.cancel();
      const match = { game, player, move, opponent, expiresAt: now() + timeoutMs, onExpire };
      pending.set(id, match);
      function checkDeadline() {
        const remaining = match.expiresAt - now();
        if (remaining <= 0) return expire(id, match);
        // Timers can fire slightly early when the clock has sub-millisecond precision.
        match.cancel = schedule(checkDeadline, Math.ceil(remaining));
      }
      match.cancel = schedule(checkDeadline, timeoutMs);
      return;
    }
    const moveIndex = Math.floor(random() * game.moves.length);
    const botMove = game.moves[moveIndex];
    return { botMove, outcome: game.resolve(move, botMove) };
  }

  function removeExpired() {
    const currentTime = now();
    const previousSize = pending.size;
    for (const [id, match] of pending) {
      if (currentTime >= match.expiresAt) expire(id, match);
    }
    return previousSize - pending.size;
  }

  // Enforce the deadline on both clicks, even between cleanup runs.
  function lookupForOpponent(id, user) {
    const match = pending.get(id);
    if (!match || now() >= match.expiresAt) {
      if (match) expire(id, match);
      return { error: 'This challenge has expired or is no longer active. Start a new round.' };
    }
    if (match.opponent !== user) return { error: 'Only the challenged player can respond.' };
    return { match };
  }

  function accept(id, user, onExpire) {
    const { match, error } = lookupForOpponent(id, user);
    if (error) return { error };
    if (match.accepted) return { error: 'You already accepted this challenge.' };
    match.accepted = true;
    match.onExpire = onExpire;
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
    match.cancel();
    return { player: match.player, firstMove: match.move, outcome };
  }

  return { start, accept, finish, removeExpired };
}
