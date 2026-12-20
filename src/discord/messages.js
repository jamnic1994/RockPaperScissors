const icons = new Map([['rock', '🪨'], ['paper', '📄'], ['scissors', '✂️']]);
const mention = id => `<@${id}>`;
const expiration = deadline => `⏳ Expires <t:${deadline}:R>`;

export function label(move) {
  return move[0].toUpperCase() + move.slice(1);
}

export function moveIcon(move) {
  return icons.get(move);
}

function displayMove(move) {
  const icon = moveIcon(move);
  return icon ? `${icon} **${label(move)}**` : `**${label(move)}**`;
}

function winningPlay(moves, { winner, verb }) {
  return `${label(moves[winner])} ${verb} ${moves[1 - winner]}.`;
}

const drawSummary = "🤝 **It's a draw!**";

export function botResult(game, move, { botMove, outcome }) {
  let summary = drawSummary;
  if (outcome.winner !== null) {
    const winner = outcome.winner === 0 ? '🏆 **You win!**' : '🤖 **The bot wins!**';
    summary = `${winner} ${winningPlay([move, botMove], outcome)}`;
  }
  return [
    `🎮 **${game.name}**`, '',
    `You chose ${displayMove(move)}.`,
    `The bot chose ${displayMove(botMove)}.`, '', summary,
  ].join('\n');
}

export function multiplayerResult(playerIds, moves, outcome) {
  const players = playerIds.map(mention);
  const choices = players.map((player, i) => `${player} chose ${displayMove(moves[i])}.`);
  const summary = outcome.winner === null
    ? drawSummary
    : `🏆 **${players[outcome.winner]} wins!** ${winningPlay(moves, outcome)}`;
  return [...choices, '', summary].join('\n');
}

export function movePrompt(game, opponent) {
  const target = opponent ? mention(opponent) : 'the bot';
  return `🎮 **${game.name}** vs ${target}\nChoose your move.`;
}

export function confirmation(opponent, move, deadline) {
  return `**Challenge sent to ${mention(opponent)}**\nYour move: ${displayMove(move)}\n${expiration(deadline)}`;
}

// Keep the chosen move out of the public invitation's inputs.
export function invitation(game, player, opponent, deadline, rematch = false) {
  return [
    `🎮 **${game.name}**`,
    `${mention(player)} has challenged ${mention(opponent)}${rematch ? ' to a rematch' : ''}!`,
    'Choose a move to play or ❌ to decline.',
    expiration(deadline),
  ].join('\n');
}

export function expired(player, opponent) {
  return {
    publicText: `Challenge expired. ${mention(opponent)} did not respond to ${mention(player)} in time.`,
    privateText: 'Challenge expired.',
  };
}

export function withdrawn(player, opponent) {
  return {
    publicText: `${mention(player)} withdrew their challenge to ${mention(opponent)}.`,
    privateText: 'Challenge withdrawn.',
  };
}

export function declined(player, opponent) {
  return {
    publicText: `${mention(opponent)} declined the challenge from ${mention(player)}.`,
    privateText: 'Challenge declined.',
  };
}

export const completed = 'Challenge completed.';
export const cancelled = 'Challenge cancelled.';
export const selectionExpired = 'Move selection expired.';
export const rematchExpired = 'Rematch expired.';

export function invitationFailure(rematch) {
  return rematch
    ? 'Could not send the rematch. Use `/challenge` to start a new round.'
    : 'Could not send the challenge. Please try again.';
}
