# Rock Paper Scissors

Play a round of Rock Paper Scissors in Discord against the bot or another server member. The bot registers one slash command, `/challenge`.

## How to play

Choose **Rock**, **Paper** or **Scissors** in the required `object` field. The optional `opponent` field determines who plays against you.

| Example | What happens |
| --- | --- |
| `/challenge object:Rock` | The bot picks a random move and immediately posts both moves and the result. |
| `/challenge object:Paper opponent:@Jamie` | The bot posts a public invitation without revealing your move. Jamie clicks **Accept** and picks a move from a private menu. The bot then posts both moves and the result in the channel. |

**Known scoring bug** — Player moves use lowercase values such as `rock`, while the rules in [game.js](game.js) use keys such as `Rock`. Every player-versus-player round currently reports a draw. Against the bot, player wins are incorrectly reported as draws.

## Run locally

You'll need Node.js 18 or later, npm, a Discord application and a server where you can install it.

### 1. Install dependencies

```sh
git clone https://github.com/jamnic1994/RockPaperScissors.git
cd RockPaperScissors
npm ci
```

### 2. Configure the Discord application

Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). Install it on your test server with the `applications.commands` and `bot` scopes and the **Send Messages** permission.

Create a file named `.env` in the project root. Replace the placeholders with the application ID and public key from **General Information** and the token from **Bot**.

```dotenv
APP_ID=your_application_id
PUBLIC_KEY=your_public_key
DISCORD_TOKEN=your_bot_token
PORT=3000
```

Keep the bot token private. Git ignores `.env`. You can omit `PORT` to use the default port of `3000`.

### 3. Start the server

```sh
npm start
```

For development, use `npm run dev` to restart the server automatically when files change.

### 4. Connect Discord to your local server

The Express server receives signed HTTP requests at `POST /interactions`. Discord needs a public HTTPS URL to reach it. For local development, you can run [ngrok](https://ngrok.com/) in a second terminal while the server is running.

```sh
ngrok http 3000
```

If you changed `PORT`, use the same port for the tunnel. Append `/interactions` to the HTTPS forwarding URL and save it as the application's **Interactions Endpoint URL** in the Developer Portal.

For example, if the tunnel forwards `https://example.ngrok.app`, enter `https://example.ngrok.app/interactions`. Update this setting whenever the forwarding URL changes.

### 5. Register the command

**Registration replaces all global commands for the configured application** with the list in [commands.js](commands.js), currently just `/challenge`. Check `APP_ID` before running this on an application that already has commands.

```sh
npm run register
```

Run registration once during setup and again when command definitions change. To check the connection, open a channel in your test server and run `/challenge` with an object selected and no opponent. You should see both moves in the reply.

## Multiplayer limitations

- Anyone who can see a challenge can click **Accept**. The bot removes the invitation before it checks the player's identity at move selection, so another member can interrupt a game.
- Pending challenges live in memory and have no timeout. Restarting the server clears them, including during development reloads. The bot does not save scores or match history.

## Code guide

| File | Responsibility |
| --- | --- |
| [app.js](app.js) | Verifies incoming requests, handles commands and components, and tracks pending games. |
| [commands.js](commands.js) | Defines and registers the global slash command. |
| [game.js](game.js) | Defines moves, builds menu choices and calculates results. |
| [utils.js](utils.js) | Sends Discord API requests and supplies random bot moves and formatting helpers. |
| [examples/](examples/) | Contains reference code from the Discord tutorial. The running bot uses the root-level files. |

## License

[MIT](LICENSE)
