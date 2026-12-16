export function label(move) {
  return move[0].toUpperCase() + move.slice(1);
}

export const userCommand = 'Challenge to Rock Paper Scissors';

export function buildCommands(games) {
  const commands = Array.from(games, ([name, game]) => ({
    name,
    description: `Challenge the bot or another member to ${game.name}`,
    type: 1,
    integration_types: [0, 1],
    contexts: [0, 2],
    options: [
      {
        name: 'opponent',
        description: 'Leave empty to play the bot.',
        type: 6,
        required: false,
      },
    ],
  }));
  if (games.has('challenge')) {
    commands.push({ name: userCommand, type: 2, integration_types: [0, 1], contexts: [0, 2] });
  }
  return commands;
}
