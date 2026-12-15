import { matchOptions } from './config.js';

function scheduleExpiration(callback, delay) {
  const timer = setTimeout(callback, delay);
  timer.unref();
  return () => clearTimeout(timer);
}

export function createMatches(random = Math.random, {
  timeoutSeconds,
  allowSelfChallenges,
  now = () => performance.now(),
  schedule = scheduleExpiration,
  debug = () => {},
} = {}) {
  const options = matchOptions(timeoutSeconds, allowSelfChallenges);
  const timeoutMs = options.timeoutSeconds * 1000;

  // The original command ID keeps concurrent rounds between the same players separate.
  const pending = new Map();

  function expire(id, match) {
    if (pending.get(id) !== match) return;
    pending.delete(id);
    match.cancel();
    debug('challengeExpired');
    match.onExpire?.();
  }

  function start(id, game, player, move, opponent, onExpire) {
    if (!game.moves.includes(move)) throw new RangeError('Unknown move');
    if (opponent) {
      if (opponent === player && !options.allowSelfChallenges) {
        return { error: "You can't challenge yourself. Choose another player or leave the opponent empty to play against me." };
      }

      // Acceptance shares the invitation's deadline so an unfinished menu also expires.
      const previous = pending.get(id);
      if (previous) {
        previous.cancel();
        debug('timerCancelled');
      }
      const match = { game, player, move, opponent, expiresAt: now() + timeoutMs, onExpire };
      pending.set(id, match);
      function checkDeadline() {
        const remaining = match.expiresAt - now();
        if (remaining <= 0) return expire(id, match);
        // Timers can fire slightly early when the clock has sub-millisecond precision.
        match.cancel = schedule(checkDeadline, Math.ceil(remaining));
      }
      match.cancel = schedule(checkDeadline, timeoutMs);
      debug('challengeCreated');
      return;
    }
    const moveIndex = Math.floor(random() * game.moves.length);
    const botMove = game.moves[moveIndex];
    const outcome = game.resolve(move, botMove);
    debug('botMatchCompleted');
    return { botMove, outcome };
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
    debug('challengeAccepted');
    return { moves: match.game.moves };
  }

  function finish(id, user, move) {
    const { match, error } = lookupForOpponent(id, user);
    if (error) return { error };
    if (!match.accepted) return { error: 'Accept the challenge first.' };
    if (!match.game.moves.includes(move)) return { error: 'Invalid move.' };
    debug('moveSubmitted');
    const outcome = match.game.resolve(match.move, move);
    // A repeated selection must not publish a second result.
    pending.delete(id);
    match.cancel();
    debug('timerCancelled');
    debug('matchCompleted');
    return { player: match.player, firstMove: match.move, outcome };
  }

  return { start, accept, finish, removeExpired };
}
