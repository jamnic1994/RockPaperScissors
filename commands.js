import 'dotenv/config';
import { games } from './src/games/index.js';
import { buildCommands } from './src/discord/commands.js';
import { DiscordRequest, failureFields } from './src/discord/api.js';
import { ConfigurationError, registrationConfig } from './src/config.js';
import { createLogger } from './src/logger.js';

// Importing this entry point replaces every global command. Tests use the builder directly.
const runtime = { nodeEnv: process.env.NODE_ENV };
let logger = createLogger('ERROR', console, runtime);
try {
  const { appId, logLevel } = registrationConfig({
    APP_ID: process.env.APP_ID,
    DISCORD_TOKEN: process.env.DISCORD_TOKEN,
    LOG_LEVEL: process.env.LOG_LEVEL,
  });
  logger = createLogger(logLevel, console, runtime);
  logger.debug('configured');
  await DiscordRequest(`applications/${appId}/commands`, {
    method: 'PUT',
    responseType: 'none',
    body: buildCommands(games),
  });
  logger.info('registered');
} catch (error) {
  if (error instanceof ConfigurationError) logger.error('invalidConfig', { setting: error.setting });
  else logger.error('registrationFailed', failureFields(error, 'registerCommands'));
  process.exitCode = 1;
}
