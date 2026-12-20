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
  wallNow = Date.now,
  schedule = scheduleExpiration,
  debug = () => {},
} = {}) {
  const options = matchOptions(timeoutSeconds, allowSelfChallenges);
  const timeoutMs = options.timeoutSeconds * 1000;

  // The original command ID keeps concurrent rounds between the same players separate.
  const pending = new Map();

  function close(id, match, event) {
    pending.delete(id);
    match.cancelTimer();
    if (event !== 'challengeExpired') debug('timerCancelled');
    debug(event);
  }

  function expire(id, match) {
    if (pending.get(id) !== match) return;
    close(id, match, 'challengeExpired');
    match.onExpire?.();
  }

  function opponentError(player, opponent) {
    if (opponent === player && !options.allowSelfChallenges) {
      return "You can't challenge yourself. Choose another player or leave the opponent empty to play against me.";
    }
  }

  function start(id, game, player, move, opponent, onExpire) {
    if (!game.moves.includes(move)) throw new RangeError('Unknown move');
    if (opponent) {
      const error = opponentError(player, opponent);
      if (error) return { error };

      if (pending.has(id)) return { error: 'This challenge is already active.' };
      // Capture both clocks at creation. Wall-clock changes must never alter the time left to play.
      const deadlineUnixMs = wallNow() + timeoutMs;
      const match = { game, player, move, opponent, expiresAt: now() + timeoutMs, onExpire };
      pending.set(id, match);
      function checkDeadline() {
        if (pending.get(id) !== match) return;
        const remaining = match.expiresAt - now();
        if (remaining <= 0) return expire(id, match);
        // Timers can fire slightly early when the clock has sub-millisecond precision.
        match.cancelTimer = schedule(checkDeadline, Math.ceil(remaining));
      }
      match.cancelTimer = schedule(checkDeadline, timeoutMs);
      debug('challengeCreated');
      return { timeoutSeconds: options.timeoutSeconds, deadlineUnixMs };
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

  // A click at the deadline must lose even if the timer hasn't run yet.
  function lookup(id, user, role) {
    const match = pending.get(id);
    if (!match || now() >= match.expiresAt) {
      if (match) expire(id, match);
      return { error: 'This challenge has expired or is no longer active. Start a new round.' };
    }
    if (match[role] !== user) {
      const error = role === 'player'
        ? 'Only the challenger can withdraw this challenge.'
        : 'Only the challenged player can respond.';
      return { error };
    }
    return { match };
  }

  function decline(id, user) {
    const { match, error } = lookup(id, user, 'opponent');
    if (error) return { error };
    close(id, match, 'challengeDeclined');
    return { player: match.player, opponent: match.opponent };
  }

  function endChallenge(id, user, event) {
    const { match, error } = lookup(id, user, 'player');
    if (error) return { error };
    close(id, match, event);
    return { player: match.player, opponent: match.opponent };
  }

  function cancel(id, user) {
    return endChallenge(id, user, 'challengeCancelled');
  }

  // Only failed publication uses this transition. A late failure cannot undo a terminal action.
  function abort(id, player) {
    return endChallenge(id, player, 'challengeAborted');
  }

  function finish(id, user, move) {
    const { match, error } = lookup(id, user, 'opponent');
    if (error) return { error };
    if (!match.game.moves.includes(move)) return { error: 'Invalid move.' };
    debug('moveSubmitted');
    const outcome = match.game.resolve(match.move, move);
    // A repeated selection must not publish a second result.
    close(id, match, 'matchCompleted');
    return { player: match.player, firstMove: match.move, outcome };
  }

  return { opponentError, start, decline, cancel, abort, finish, removeExpired };
}
