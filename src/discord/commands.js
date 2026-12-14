export function label(move) {
  return move[0].toUpperCase() + move.slice(1);
}

export function buildCommands(games) {
  return Array.from(games, ([name, game]) => ({
    name,
    description: `Challenge the bot or another member to ${game.name}`,
    type: 1,
    integration_types: [0, 1],
    contexts: [0, 2],
    options: [
      {
        name: 'object',
        description: 'Pick your move',
        type: 3,
        required: true,
        choices: game.moves.map(value => ({ name: label(value), value })),
      },
      {
        name: 'opponent',
        description: 'Leave empty to play the bot.',
        type: 6,
        required: false,
      },
    ],
  }));
}
