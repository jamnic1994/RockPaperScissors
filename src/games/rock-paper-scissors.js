const rules = {
  rock: { beats: 'scissors', verb: 'crushes' },
  paper: { beats: 'rock', verb: 'covers' },
  scissors: { beats: 'paper', verb: 'cuts' },
};

export const rockPaperScissors = {
  name: 'Rock Paper Scissors',
  moves: Object.keys(rules),

  resolve(first, second) {
    if (!Object.hasOwn(rules, first) || !Object.hasOwn(rules, second)) {
      throw new RangeError('Unknown move');
    }
    if (first === second) return { winner: null };

    // With two distinct legal moves, exactly one beats the other.
    if (rules[first].beats === second) {
      return { winner: 0, verb: rules[first].verb };
    }
    return { winner: 1, verb: rules[second].verb };
  },
};
