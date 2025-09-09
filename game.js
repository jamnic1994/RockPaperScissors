import { capitalize } from './utils.js';

export function getResult(p1, p2) {
  let gameResult;
  if (RPSChoices[p1.objectName] && RPSChoices[p1.objectName][p2.objectName]) {
    // o1 wins
    gameResult = {
      win: p1,
      lose: p2,
      verb: RPSChoices[p1.objectName][p2.objectName],
    };
  } else if (
    RPSChoices[p2.objectName] &&
    RPSChoices[p2.objectName][p1.objectName]
  ) {
    // o2 wins
    gameResult = {
      win: p2,
      lose: p1,
      verb: RPSChoices[p2.objectName][p1.objectName],
    };
  } else {
    // tie -- win/lose don't
    gameResult = { win: p1, lose: p2, verb: 'tie' };
  }

  return formatResult(gameResult);
}

function formatResult(result) {
  const { win, lose, verb } = result;
  return verb === 'tie'
    ? `<@${win.id}> and <@${lose.id}> draw with **${win.objectName}**`
    : `<@${win.id}>'s **${win.objectName}** ${verb} <@${lose.id}>'s **${lose.objectName}**`;
}

// this is just to figure out winner + verb
const RPSChoices = {
  Rock: {
    description: 'sedimentary, igneous, or perhaps even metamorphic',
    scissors: 'crushes',
  },
  Scissors: {
    description: 'careful ! sharp ! edges !!',
    paper: 'cuts',
  },
  Paper: {
    description: 'versatile and iconic',
    rock: 'covers',
  },
};

export function getRPSChoices() {
  return Object.entries(RPSChoices).map(([key, data]) => ({
    name: key,
    description: data.description,
  }));
}
// Function to fetch shuffled options for select menu
export function getShuffledOptions() {
  return getRPSChoices()
      .map(choice => ({
        label: capitalize(choice.name),    // What user sees
        value: choice.name.toLowerCase(), // What gets sent back
        description: choice.description,  // Optional
      }))
      .sort(() => Math.random() - 0.5);
}

