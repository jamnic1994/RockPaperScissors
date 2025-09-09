import 'dotenv/config';
import express from 'express';
import {
  ButtonStyleTypes,
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  MessageComponentTypes,
  verifyKeyMiddleware,
} from 'discord-interactions';
import {getRandomEmoji, DiscordRequest, getRandomBotChoice} from './utils.js';
import { getShuffledOptions, getResult } from './game.js';

// Create an express app
const app = express();
// Get port, or default to 3000
const PORT = process.env.PORT || 3000;
// To keep track of our active games
const activeGames = {};

/**
 * Interactions endpoint URL where Discord will send HTTP requests
 * Parse request body and verifies incoming requests using discord-interactions package
 */
app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async function (req, res) {
  // Interaction id, type and data
  const { id, type, data } = req.body;

  /**
   * Handle verification requests
   */
  if (type === InteractionType.PING) {
    return res.send({ type: InteractionResponseType.PONG });
  }

  /**
   * Handle slash command requests
   * See https://discord.com/developers/docs/interactions/application-commands#slash-commands
   */
  if (type === InteractionType.APPLICATION_COMMAND) {
    const { name } = data;

    // "test" command
    if (name === 'test') {
      // Send a message into the channel where command was triggered from
      return res.send({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          flags: InteractionResponseFlags.IS_COMPONENTS_V2,
          components: [
            {
              type: MessageComponentTypes.TEXT_DISPLAY,
              // Fetches a random emoji to send from a helper function
              content: `Hello World ${getRandomEmoji()}!!`
            }
          ]
        },
      });
    }

// inside your interaction handler
    if (name === 'challenge' && id) {
      const context = req.body.context;

      // User ID of challenger
      const userId = context === 0 ? req.body.member.user.id : req.body.user.id;

      // Extract options
      const options = req.body.data.options || [];
      const opponentOption = options.find(o => o.name === 'opponent');
      const objectOption = options.find(o => o.name === 'object');

      const opponentId = opponentOption ? opponentOption.value : null;
      const objectName = objectOption.value;

      // === PvP Mode ===
      if (opponentId && opponentId !== process.env.APP_ID) {
        // Save the challenger’s choice in activeGames
        activeGames[id] = {
          challengerId: userId,
          opponentId,
          objectName,
        };

        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            flags: InteractionResponseFlags.IS_COMPONENTS_V2,
            components: [
              {
                type: MessageComponentTypes.TEXT_DISPLAY,
                content: `Rock Paper Scissors challenge from <@${userId}> to <@${opponentId}>!`,
              },
              {
                type: MessageComponentTypes.ACTION_ROW,
                components: [
                  {
                    type: MessageComponentTypes.BUTTON,
                    custom_id: `accept_button_${req.body.id}`,
                    label: 'Accept',
                    style: ButtonStyleTypes.PRIMARY,
                  },
                ],
              },
            ],
          },
        });
      }

      // === PvBot Mode ===
      else {
        const botChoice = getRandomBotChoice(); // helper function
        const resultStr = getResult(
            { id: userId, objectName },
            { id: 'BOT', objectName: botChoice }
        );

        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            flags: InteractionResponseFlags.IS_COMPONENTS_V2,
            components: [
              {
                type: MessageComponentTypes.TEXT_DISPLAY,
                content: `You chose **${objectName}**. The bot chose **${botChoice}**.\n\n${resultStr}`,
              },
            ],
          },
        });
      }
    }

    console.error(`unknown command: ${name}`);
    return res.status(400).json({ error: 'unknown command' });
  }

  if (type === InteractionType.MESSAGE_COMPONENT) {
    const componentId = data.custom_id;

    // === Accept Button ===
    if (componentId.startsWith('accept_button_')) {
      const gameId = componentId.replace('accept_button_', '');

      try {
        await res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            flags: InteractionResponseFlags.EPHEMERAL | InteractionResponseFlags.IS_COMPONENTS_V2,
            components: [
              {
                type: MessageComponentTypes.TEXT_DISPLAY,
                content: 'What is your object of choice?',
              },
              {
                type: MessageComponentTypes.ACTION_ROW,
                components: [
                  {
                    type: MessageComponentTypes.STRING_SELECT,
                    custom_id: `select_choice_${gameId}`,
                    options: getShuffledOptions(), // ✅ call function
                  },
                ],
              },
            ],
          },
        });

        // Delete the challenge message (keeps channel clean)
        const endpoint = `webhooks/${process.env.APP_ID}/${req.body.token}/messages/${req.body.message.id}`;
        await DiscordRequest(endpoint, { method: 'DELETE' });
      } catch (err) {
        console.error('Error sending accept flow:', err);
      }
    }

    // === Choice Select ===
    else if (componentId.startsWith('select_choice_')) {
      const gameId = componentId.replace('select_choice_', '');

      if (activeGames[gameId]) {
        const context = req.body.context;
        const userId = context === 0 ? req.body.member.user.id : req.body.user.id;
        const objectName = data.values[0];

        // ✅ Only allow the *challenged opponent* to pick
        if (userId !== activeGames[gameId].opponentId) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              flags: InteractionResponseFlags.EPHEMERAL,
              content: "❌ You are not the challenged opponent!",
            },
          });
        }

        // Challenger details already stored
        const challenger = {
          id: activeGames[gameId].challengerId,
          objectName: activeGames[gameId].objectName,
        };

        const opponent = { id: userId, objectName };

        // Build a descriptive result string
        const outcome = getResult(challenger, opponent); // e.g., "Rock crushes Scissors! You win!"
        const resultStr = `<@${challenger.id}> chose **${challenger.objectName}**.\n` +
            `<@${opponent.id}> chose **${opponent.objectName}**.\n\n` +
            `**${outcome}**`;

        // Clear the game
        delete activeGames[gameId];

        try {
          // Public result message
          await res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              flags: InteractionResponseFlags.IS_COMPONENTS_V2,
              components: [
                {
                  type: MessageComponentTypes.TEXT_DISPLAY,
                  content: resultStr,
                },
              ],
            },
          });

          // Update ephemeral "choice" menu → confirmation
          const endpoint = `webhooks/${process.env.APP_ID}/${req.body.token}/messages/${req.body.message.id}`;
          await DiscordRequest(endpoint, {
            method: 'PATCH',
            body: {
              components: [
                {
                  type: MessageComponentTypes.TEXT_DISPLAY,
                  content: '✅ Nice choice ' + getRandomEmoji(),
                },
              ],
            },
          });
        } catch (err) {
          console.error('Error sending result:', err);
        }
      }
    }

    return;
  }


  console.error('unknown interaction type', type);
  return res.status(400).json({ error: 'unknown interaction type' });
});

app.listen(PORT, () => {
  console.log('Listening on port', PORT);
});
