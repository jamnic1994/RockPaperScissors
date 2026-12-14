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
    const winner = rules[first].beats === second ? 0 : 1;
    return { winner, verb: rules[winner === 0 ? first : second].verb };
  },
};
