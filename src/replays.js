export const replayLifetimeMs = 5 * 60 * 1000;

// One completed multiplayer round can produce at most one new challenge.
export function createRematch(player, opponent, { now, schedule, onExpire }) {
  const deadline = now() + replayLifetimeMs;
  let active = true;
  let cancelTimer = schedule(checkDeadline, replayLifetimeMs);

  function checkDeadline() {
    if (!active) return;
    const remaining = deadline - now();
    if (remaining > 0) {
      cancelTimer = schedule(checkDeadline, Math.ceil(remaining));
      return;
    }
    active = false;
    cancelTimer();
    onExpire();
  }

  function opponentFor(user) {
    if (active && now() >= deadline) checkDeadline();
    if (!active) return { error: 'This rematch is no longer available. Start a new round.' };
    if (user === player) return { opponent };
    if (user === opponent) return { opponent: player };
    return { error: 'Only the original players can request a rematch.' };
  }

  // Opening a picker doesn't reserve the rematch. Claim only after validating a move.
  function claim(user) {
    const result = opponentFor(user);
    if (!result.error) {
      active = false;
      cancelTimer();
    }
    return result;
  }

  return { opponentFor, claim };
}
