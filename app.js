import 'dotenv/config';
import express from 'express';
import { verifyKeyMiddleware } from 'discord-interactions';
import { games } from './src/games/index.js';
import { createMatches } from './src/matches.js';
import { createHandler } from './src/discord/interactions.js';
import { DiscordRequest, updateMessage } from './src/discord/api.js';
import { ConfigurationError, serverConfig } from './src/config.js';
import { createLogger } from './src/logger.js';

const runtime = { nodeEnv: process.env.NODE_ENV, npmScript: process.env.npm_lifecycle_event };

function start({ appId, publicKey, port, matches, logLevel }) {
  const logger = createLogger(logLevel, console, runtime);
  logger.debug('configured');
  const app = express();
  const rounds = createMatches(Math.random, { ...matches, debug: logger.debug });
  const handle = createHandler(games, rounds, appId, DiscordRequest, logger);

  app.post('/interactions', verifyKeyMiddleware(publicKey), async (req, res) => {
    const { response, cleanup } = handle(req.body);
    // Acknowledge the interaction before waiting on a separate message cleanup request.
    res.send(response);

    if (cleanup) {
      const endpoint = `webhooks/${appId}/${req.body.token}/messages/${req.body.message.id}`;
      const operation = cleanup.method === 'DELETE' ? 'deleteInvitation' : 'clearMenu';
      await updateMessage(DiscordRequest, endpoint, cleanup, operation, logger);
    }
  });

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
