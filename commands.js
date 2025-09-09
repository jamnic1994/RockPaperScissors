import 'dotenv/config';
import { getShuffledOptions} from './game.js';
import { InstallGlobalCommands } from './utils.js';

// Get the game choices from game.js
function createCommandChoices() {
  const commandChoices = [];
  const options = getShuffledOptions(); // already array of { label, value, description }

  for (let opt of options) {
    commandChoices.push({
      name: opt.label,    // capitalized name
      value: opt.value,   // actual value ("rock", "paper", etc.)
      description: opt.description,
    });
  }

  return commandChoices;
}

// Command containing options
const CHALLENGE_COMMAND = {
  name: 'challenge',
  description: 'Challenge the bot or another member to rock paper scissors',
  options: [
    {
      type: 3,
      name: 'object',
      description: 'Pick your object',
      required: true,
      choices: createCommandChoices(),
    },
    {
      type: 6, // USER type
      name: 'opponent',
      description: 'Who do you want to challenge? Leave empty to play the bot.',
      required: false,
    },
  ],
  type: 1,
  integration_types: [0, 1],
  contexts: [0, 2],
};

const ALL_COMMANDS = [CHALLENGE_COMMAND];

InstallGlobalCommands(process.env.APP_ID, ALL_COMMANDS);
