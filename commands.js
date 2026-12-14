import 'dotenv/config';
import { games } from './src/games/index.js';
import { buildCommands } from './src/discord/commands.js';
import { DiscordRequest } from './src/discord/api.js';

await DiscordRequest(`applications/${process.env.APP_ID}/commands`, {
  method: 'PUT',
  body: buildCommands(games),
});
