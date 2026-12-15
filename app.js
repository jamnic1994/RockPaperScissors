import 'dotenv/config';
import express from 'express';
import { verifyKeyMiddleware } from 'discord-interactions';
import { games } from './src/games/index.js';
import { createMatches } from './src/matches.js';
import { createHandler } from './src/discord/interactions.js';
import { DiscordRequest } from './src/discord/api.js';

const app = express();
const port = process.env.PORT || 3000;
const matches = createMatches(Math.random, {
  timeoutSeconds: process.env.CHALLENGE_TIMEOUT_SECONDS,
  allowSelfChallenges: process.env.ALLOW_SELF_CHALLENGES,
});
const handle = createHandler(games, matches, process.env.APP_ID, DiscordRequest);

app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async (req, res) => {
  const { response, cleanup } = handle(req.body);
  // Acknowledge the interaction before waiting on a separate message cleanup request.
  res.send(response);

  if (cleanup) {
    const endpoint = `webhooks/${process.env.APP_ID}/${req.body.token}/messages/${req.body.message.id}`;
    try {
      await DiscordRequest(endpoint, cleanup);
    } catch {
      console.error('Could not update the previous challenge message.');
    }
  }
});

app.listen(port, () => console.log('Listening on port', port));
