import 'dotenv/config';
import express from 'express';
import { interactionRoute } from './src/discord/route.js';
import { games } from './src/games/index.js';
import { createMatches } from './src/matches.js';
import { createHandler } from './src/discord/interactions.js';
import { DiscordRequest } from './src/discord/api.js';
import { ConfigurationError, serverConfig } from './src/config.js';
import { createLogger } from './src/logger.js';

const runtime = { nodeEnv: process.env.NODE_ENV, npmScript: process.env.npm_lifecycle_event };

function start({ appId, publicKey, port, matches, logLevel }) {
  const logger = createLogger(logLevel, console, runtime);
  logger.debug('configured');
  const app = express();
  const rounds = createMatches(Math.random, { ...matches, debug: logger.debug });
  const handle = createHandler(games, rounds, appId, DiscordRequest, logger);

  app.post('/interactions', interactionRoute({ appId, publicKey, handle, request: DiscordRequest, logger }));

  app.listen(port, () => logger.info('listening', { port }))
    .on('error', error => {
      logger.error('startupFailed', { code: error.code });
      process.exitCode = 1;
    });
}

try {
  start(serverConfig({
    APP_ID: process.env.APP_ID,
    DISCORD_TOKEN: process.env.DISCORD_TOKEN,
    PUBLIC_KEY: process.env.PUBLIC_KEY,
    PORT: process.env.PORT,
    LOG_LEVEL: process.env.LOG_LEVEL,
    CHALLENGE_TIMEOUT_SECONDS: process.env.CHALLENGE_TIMEOUT_SECONDS,
    ALLOW_SELF_CHALLENGES: process.env.ALLOW_SELF_CHALLENGES,
  }));
} catch (error) {
  const logger = createLogger('ERROR', console, runtime);
  if (error instanceof ConfigurationError) logger.error('invalidConfig', { setting: error.setting });
  else logger.error('startupFailed');
  process.exitCode = 1;
}
