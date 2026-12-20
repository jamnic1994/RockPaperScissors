# Rock Paper Scissors

Play a round of Rock Paper Scissors in Discord against the bot or another server member. Start with `/challenge` or use the **Challenge to Rock Paper Scissors** user command.

## How to play

| Start a game | Opponent |
| --- | --- |
| `/challenge` | The bot |
| `/challenge opponent:@Jamie` | Jamie |
| Right-click Jamie and choose **Apps → Challenge to Rock Paper Scissors** | Jamie |

Choose 🪨 Rock, 📄 Paper or ✂️ Scissors in the private prompt. **Cancel** closes it without posting anything. The prompt expires after five minutes. Selecting this application plays the bot. Selecting another bot, an unresolved user or yourself (by default) gives you a private error.

Against the bot, the private prompt updates in place to show both moves and the result. Nothing is posted to the channel.

Select **🔄 Play Again** to choose another move in the same private message. **↩️ Back** restores your latest result without playing another round. After five minutes of inactivity, the replay controls disappear and the last result remains visible.

Against another player, your selection starts the multiplayer countdown, updates the prompt with a private confirmation and posts an invitation to the channel.

The invitation has four grey buttons. Choose 🪨 Rock, 📄 Paper or ✂️ Scissors to play immediately, or ❌ to decline. Everyone in the channel can see the buttons, but only the invited player can use them. The original invitation updates with the result or the reason the round ended. Only a completed round reveals both moves.

To withdraw, use **↩️ Withdraw Challenge** on your private confirmation before the opponent responds. Keep that confirmation open if you might withdraw. Dismissing it hides the button and leaves the round active. Both messages show the same deadline. Discord displays whole seconds, so the timestamp rounds down by less than a second. The bot enforces the full configured timeout even if the system clock changes.

After a multiplayer win or draw, either player can select **🔄 Rematch** for five minutes. Choose a move privately to challenge the other player again. **Cancel** closes your picker and leaves the offer available. Opening a picker does not extend the deadline.

If both players choose a move, the first valid submission starts a fresh challenge with its own countdown. The previous result stays visible, its Rematch button disappears and any competing picker closes. Declined, withdrawn and expired challenges do not offer a rematch.

Run `npm test` after installing dependencies to check game rules and simulated Discord interactions offline. No credentials are required for tests.

## Continuous integration

[GitHub Actions](.github/workflows/ci.yml) checks pull requests targeting `develop` or `main` on Node.js 22, 24 and 26. Each job installs locked dependencies with `npm ci`, checks every tracked JavaScript file with `node --check` and runs `npm test`. Syntax checks parse the entry points without executing them. The tests run offline without Discord credentials, a server or a tunnel.

Open the pull request's **Checks** tab to see the failing Node.js version and step. To reproduce a failure, use the same Node.js version and run the failed command in a clean checkout.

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
LOG_LEVEL=INFO
CHALLENGE_TIMEOUT_SECONDS=300
ALLOW_SELF_CHALLENGES=false
```

Keep the bot token private. Git ignores `.env`. You can omit `PORT` to use the default port of `3000`.

`CHALLENGE_TIMEOUT_SECONDS` is optional and defaults to 300 seconds (five minutes). Use a whole number from 1 to 840. The upper limit leaves a minute for message edits within [Discord's 15-minute interaction window](https://docs.discord.com/developers/interactions/receiving-and-responding). The server rejects invalid values at startup. Restart the server after changing this setting.

For solo multiplayer testing, set `ALLOW_SELF_CHALLENGES=true` and restart the server. This lets **everyone using that bot instance** challenge themselves, including in other servers. The usual deadline still applies. Omit the setting or use `false` to disable self-challenges. Only lowercase `true` and `false` are accepted at startup.

Both entry points check that `APP_ID` is a positive decimal Discord ID, `DISCORD_TOKEN` is non-empty and `LOG_LEVEL` is valid. The server also requires a 64-character hexadecimal `PUBLIC_KEY` and a port from 1 to 65535. Invalid settings stop startup with a nonzero exit code and a diagnostic naming the setting. These checks cannot verify credentials with Discord.

### Logging

`npm run dev` prints readable console lines when `NODE_ENV` is unset. Set `NODE_ENV=development` to use this format with other launch commands. Production (`NODE_ENV=production`) always uses JSON lines, as does `npm start` by default. Both formats include UTC timestamps. Choose an uppercase `LOG_LEVEL` and restart to change the minimum severity.

With `LOG_LEVEL=DEBUG`, a completed multiplayer round in development looks like this:

```text
[2026-12-15T12:00:00.000Z] [DEBUG] Challenge created
[2026-12-15T12:00:06.000Z] [DEBUG] Move submitted
[2026-12-15T12:00:06.001Z] [DEBUG] Expiration timer cancelled
[2026-12-15T12:00:06.001Z] [DEBUG] Match completed
```

Declines, withdrawals and timeouts emit `Challenge declined`, `Challenge withdrawn` and `Challenge expired` respectively. Failed invitation posts that close an active round emit `Challenge aborted after invitation failure`. Solo rounds emit `Bot match completed`. Replay requests and timeouts emit `Play again requested` and `Replay expired`. Multiplayer rematches emit `Rematch requested` when a picker opens and `Rematch initiated` when a player commits a move. These events describe local match state and omit player identities, moves and interaction IDs.

| Minimum level | Events included |
| --- | --- |
| `DEBUG` | Configuration validation success, match lifecycle events and all events below |
| `INFO` (default) | Server startup, successful command registration, warnings and errors |
| `WARN` | Failed Discord message cleanup or expiration edits and errors |
| `ERROR` | Invalid configuration, startup failures, unexpected interaction failures, failed registration and Discord cleanup responses with HTTP 400 or 401 |

#### Interaction errors

The server verifies Discord signatures before processing gameplay. Unsigned requests receive HTTP 401. The route limits uncompressed request bodies to 1 MiB and rejects malformed signed JSON with HTTP 400.

Malformed commands and stale controls receive private notices. Unexpected failures before acknowledgement return a generic private reply when possible. After acknowledgement, the server logs failures without sending another reply. Logs omit request payloads, player moves and exception details.

#### Discord request failures

Outbound REST requests have a single five-second timeout covering the request and any required JSON body. Writes are never retried automatically. Invitation posts require a message ID. Empty or malformed JSON and unusable IDs produce an `invalidResponse` diagnostic. Command registration and message edits discard unused response bodies after Discord confirms success. A timeout can occur after Discord has applied the change. Check the result before repeating a registration. Registration failures exit with a nonzero status.

Message cleanup and expiration edits are best effort. An already deleted message (Discord code `10008` with HTTP 404) needs no further action. Other failures leave the match state unchanged and produce a warning or error. Diagnostics identify the operation and failure category, plus the HTTP status when available. For HTTP 429, a numeric `Retry-After` header is logged as `retryAfterSeconds`.

### 3. Start local development

For live Discord testing, install [Cloudflare's cloudflared CLI](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/). On Windows, run the following command in PowerShell, then reopen WebStorm and your terminal so they pick up the new PATH.

```powershell
winget install --id Cloudflare.cloudflared --exact
```

Run `npm run tunnel -- --version` to check the installation without opening a tunnel. The launcher checks PATH first, then the standard Windows Program Files locations. A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) gives your local server a temporary public HTTPS address without an account. Use it only for development. Offline tests and local bot startup do not require a tunnel.

Choose one configuration in WebStorm's **Run** dropdown or use the equivalent terminal commands.

| WebStorm configuration | Terminal | When to use it |
| --- | --- | --- |
| **Rock Paper Scissors - Dev** | `npm run dev` | Start the bot with tests and automatic restarts. |
| **Rock Paper Scissors - Cloudflare Tunnel** | `npm run tunnel` | Expose port 3000 when the bot is already running. |
| **Rock Paper Scissors - Dev + Tunnel** | Run the two commands above in separate terminals | Start both processes together when neither is running. |

The compound configuration starts both processes in parallel. The tunnel can become public before the tests finish, so make sure no other service is using port 3000. Wait for both the bot and the tunnel to be ready before saving the Discord endpoint.

Nodemon runs `npm test` before every development startup. Editing `app.js` or a JavaScript file under `src/` or `test/` restarts the cycle. Enter `rs` to restart manually. If tests fail, the bot stays offline while nodemon waits for a change or another `rs`. Each restart clears pending matches. Production startup (`npm start`) is unchanged.

### 4. Connect Discord to your local server

1. Copy the generated `https://…trycloudflare.com` URL from the tunnel's Run tab or terminal.
2. In the [Discord Developer Portal](https://discord.com/developers/applications), open your application's **General Information** page.
3. Append `/interactions` to the URL, for example `https://example.trycloudflare.com/interactions`. Paste it into **Interactions Endpoint URL** and click **Save Changes**. Express verifies signed requests at `POST /interactions`.

Update the endpoint whenever the tunnel URL changes. Restarting only the bot leaves the tunnel running. When finished, stop the tunnel and bot in their WebStorm Run tabs or press **Ctrl+C** in each terminal. If tests fail, the tunnel can still be running.

#### Troubleshooting

- **Custom port or HTTP 502** — Check the bot is listening on the tunnel's port. The shared tunnel uses `http://127.0.0.1:3000`. For another `PORT`, start **Dev** alone and run `cloudflared tunnel --url http://127.0.0.1:4000` in a terminal, substituting your port.
- **Discord cannot validate the endpoint** — Check the current tunnel hostname and the `/interactions` suffix. Allow time for DNS to resolve, then retry. An unsigned POST returning HTTP 401 is expected.
- **EADDRINUSE** — Stop the duplicate server or start only the tunnel if the bot is already running.

### 5. Register the commands

**Registration replaces all global commands for the configured application** with the list in [commands.js](commands.js), currently `/challenge` and the **Challenge to Rock Paper Scissors** user command. Check `APP_ID` before running this on an application that already has commands.

```sh
npm run register
```

Run registration once during setup and again when command definitions change. To check the connection, run `/challenge` in a test channel and select a private move. You should see both moves in the same private message with **🔄 Play Again** available. If upgrading from the version with the required `object` option, re-register to remove that option and add the user command.

## Multiplayer limitations

- The first valid move, decline or withdrawal ends the round. Self-challenges let the same person act in either role.
- Multiplayer challenges expire five minutes after creation by default. The bot attempts to clear both sets of controls at the deadline. Bot rounds are unaffected.
- If the public invitation cannot be posted, the bot closes the round and tries to notify the challenger privately. A failed rematch consumes the original offer. Start another round with `/challenge`. Stale controls return a private notice.
- Restarting the server clears private move prompts, rematch offers and pending challenges, including during development reloads. The bot does not save scores or match history.

## Architecture and adding games

The bot uses the Strategy pattern for games in which two players each choose one move. A registry maps slash command names to strategies. Both command registration and the running server use the same registry.

| Layer | Responsibility |
| --- | --- |
| [Game strategies](src/games/) | Define legal moves and resolve a pair of moves without Discord or network access. |
| [Match service](src/matches.js) | Chooses bot moves, tracks invitations by interaction ID and checks who can play. |
| [Rematch rules](src/replays.js) | Check participant permissions and enforce one claim per result within five minutes. |
| [Discord adapter](src/discord/) | Builds commands, routes interactions, controls message visibility and sends REST requests. |
| [Discord components](src/discord/components.js) | Build buttons and select menus, parse component IDs and map choices to the active game's moves. Run `node --test test/components.test.js` to check these controls offline. |
| [Discord messages](src/discord/messages.js) | Formats prompts, invitations, confirmations and results from explicit inputs. Run `node --test test/messages.test.js` to check the wording and formatting offline. |
| [app.js](app.js) and [commands.js](commands.js) | Start the HTTP server and deploy global commands, respectively. |
| [Configuration](src/config.js) and [logger](src/logger.js) | Validate supplied settings and emit structured diagnostics with approved fields. |

### Add a simultaneous-choice game

1. Create a module in [src/games/](src/games/) following [Rock Paper Scissors](src/games/rock-paper-scissors.js). Export a display `name`, a `moves` array of unique lowercase strings and a pure `resolve(first, second)` function. Each move appears in the private picker and public invitation. Moves without an icon use text labels. Games with more than four moves use a select menu.
2. Return `{ winner: null }` for a draw. Otherwise return `{ winner: 0, verb: 'beats' }` for a first-player win or `{ winner: 1, verb: 'beats' }` for a second-player win. The verb describes what the winning move does to the losing move.
3. Add a unique command name and strategy to [the registry](src/games/index.js). Keep `challenge` mapped to Rock Paper Scissors.
4. Add rule tests and run `npm test`. [The interaction tests](test/interactions.test.js) demonstrate a second game using the shared flow.
5. When ready to deploy, restart the server and register the updated global commands as described above.

Games with multiple turns or a board will need their own match flow. Keep their rules independent of the Discord adapter.

## License

[MIT](LICENSE)
