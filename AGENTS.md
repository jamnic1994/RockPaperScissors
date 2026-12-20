# Rock Paper Scissors contributor guide

These instructions apply to the entire repository.

## Strict rules

1. Never commit or push directly to `main`. Base all work on `develop`. Start each new task on a feature branch from the latest `origin/develop` and target `develop` in pull requests.
2. Never read, print, log, or commit `.env`, `config.json`, or Discord tokens. Leave credentials to the runtime. Avoid environment dumps, raw interaction payloads and authorization headers. Stage only intended files.
3. Keep pure Rock Paper Scissors rules decoupled from Discord interaction handlers. Determine outcomes from explicit moves alone. Keep Discord IDs, mentions, HTTP requests, credentials and random move selection outside the outcome calculation. Tests must run offline without starting the server or registering commands.
4. Keep every change readable and well structured. Use descriptive names and focused functions. Add concise comments wherever the reasoning, a Discord interaction flow or a game rule would otherwise be hard to follow. Avoid comments that repeat the code.

## Runtime and repository layout

Use Node.js 18 or later and npm. The project uses JavaScript ES modules. There is no `discord.js` dependency or version. Express receives signed HTTP interactions through `discord-interactions` (declared `^4.0.0`, locked to `4.3.0`).

| Path | Purpose |
| --- | --- |
| `app.js` | Express entry point and interaction route setup. |
| `src/discord/route.js` | Raw request handling, Discord signature verification, acknowledgement, cleanup and route error handling. |
| `test/route.test.js` | Exercises Express middleware offline with synthetic signed requests and an in-memory response. |
| `commands.js` | Deploys global commands immediately on import. |
| `src/config.js` | Validates server, registration and match options from explicit inputs. |
| `src/logger.js` | Filters structured events by severity and permits only approved diagnostic fields. |
| `test/config.test.js`, `test/logger.test.js` | Check startup settings, log levels and sensitive data exclusion using synthetic inputs. |
| `src/games/index.js` | Maps slash command names to game strategies for registration and play. |
| `src/games/rock-paper-scissors.js` | Pure move definitions and scoring. |
| `src/matches.js` | Bot move selection, opponent checks, multiplayer deadlines and expired match removal. |
| `src/replays.js` | Multiplayer rematch permissions, single-use claims and expiry. |
| `test/replays.test.js` | Tests rematch claims and deadlines with an injected clock and scheduler. |
| `src/discord/commands.js` | Builds slash and user command payloads from the game registry without deploying them. |
| `src/discord/interactions.js` | Routes interactions, coordinates gameplay and controls message visibility and delivery. |
| `src/discord/components.js` | Builds buttons, menus and action rows, validates component IDs and resolves move indices. |
| `test/components.test.js` | Checks control layouts, identifier round trips and malformed input. |
| `src/discord/messages.js` | Formats move labels, prompts, results and challenge messages without network calls or match state. |
| `test/messages.test.js` | Checks exact Discord text, mentions, emojis, line breaks and relative timestamps. |
| `src/discord/api.js` | Bounds Discord REST requests, classifies failures and handles message cleanup errors. |
| `test/api.test.js` | Exercises synthetic HTTP responses, network failures, timeouts and cleanup diagnostics. |
| `test/games.test.js` | Checks all nine ordered Rock Paper Scissors move pairs and invalid move rejection. |
| `test/matches.test.js` | Tests self-challenge policy, configuration, deadlines and cleanup using an injected clock. |
| `test/interactions.test.js` | Tests simulated bot and multiplayer rounds, opponent permissions, concurrent matches and command generation with a second strategy. |
| `scripts/tunnel.js` | Locates cloudflared and starts the development tunnel or checks its version. |
| `package.json`, `package-lock.json` | Scripts, runtime requirements and dependency versions. |
| `.github/workflows/ci.yml` | Pull request checks for `develop` and `main` on Node.js 22, 24 and 26. |
| `.run/` | Shared WebStorm configurations for Dev, Cloudflare Tunnel and Dev + Tunnel. Keep compound references aligned with the configuration names. |
| `renovate.json`, `.gitignore` | Dependency update settings and Git exclusions. |
| `README.md`, `AGENTS.md`, `LICENSE` | User setup, contributor instructions and MIT license. |

## Commands

Run from the repository root.

CI uses `npm ci`, checks syntax for all tracked JavaScript files and runs `npm test`. Keep the workflow read-only and independent of Discord credentials. Never start the server, launch a tunnel or register commands in CI.

| Task | Command | Behaviour |
| --- | --- | --- |
| Install | `npm ci` | Installs locked dependencies. |
| Run | `npm start` | Runs `node app.js` on `PORT` (default 3000). |
| Develop | `npm run dev` | WebStorm's **Rock Paper Scissors - Dev** launches nodemon. Each launch and restart requires `npm test` to pass. It watches `app.js` and JavaScript under `src/` and `test/`. Enter `rs` to retry manually. |
| Live Discord tunnel | `npm run tunnel` | `scripts/tunnel.js` looks for cloudflared on PATH and in Windows Program Files. Use only for requested live testing on port 3000. Check installation offline with `npm run tunnel -- --version`. |
| Check syntax offline | `node --check app.js` and `node --check commands.js` | Parses the entry points without executing them. Run `node --check` separately for each changed file under `src/` and `test/`. |
| Run all tests offline | `npm test` | Runs `node --test` without loading runtime configuration, starting the server or registering commands. |
| Check game rules | `node --test test/games.test.js` | Runs only the scoring and invalid move tests. |
| Check configuration and logging | `node --test test/config.test.js test/logger.test.js` | Tests validators and captured JSON logs offline. |
| Check match rules | `node --test test/matches.test.js` | Exercises self-challenge validation and deadlines without real-time delays. |
| Check rematch rules | `node --test test/replays.test.js` | Exercises permissions and expiry offline. |
| Check Discord components | `node --test test/components.test.js` | Checks generated controls and component parsing offline. |
| Check Discord messages | `node --test test/messages.test.js` | Checks formatting offline with synthetic inputs. |
| Check Discord interactions | `node --test test/interactions.test.js` | Runs simulated interactions and command payload tests offline. |
| Check interaction route | `node --test test/route.test.js` | Tests verification and failure handling without listening on a port. |
| Check REST responses | `node --test test/api.test.js` | Uses injected transports and abort signals without contacting Discord. |
| Deploy application commands | `npm run register` | Runs `node commands.js`. Replaces **all global commands** for the configured application with commands from the game registry, currently `/challenge` and **Challenge to Rock Paper Scissors**. |

Run registration only for initial setup or intentional command changes. Never import `commands.js` in tests. Starting the server does not register commands.

For live tests, WebStorm's **Rock Paper Scissors - Dev + Tunnel** starts the two processes in parallel. Verify the port is free first. Use the temporary HTTPS URL plus `/interactions` in Discord. Stop the tunnel separately when finished, even if the bot failed to start. Offline tests must never launch a tunnel.

## Configuration and logging

Keep request bytes intact until Discord signature verification. Forward asynchronous failures to the Express 4 route error handler. Only send private fallback replies for verified interactions before acknowledgement. Never send a second response or forward raw errors to logs.

Keep one five-second REST timeout through JSON body reading in `src/discord/api.js`. Use `publishMessage` for invitation posts that require a message ID. Use `responseType: 'none'` for command registration and message edits so unused response bodies are discarded. Do not automatically retry writes. Only suppress HTTP 404 with Discord code `10008` during message cleanup. Use `failureFields` for approved diagnostics and inject synthetic transports with `createDiscordRequest` in offline tests.

Use the same approved log entry for readable development output and production JSON. Explicit `NODE_ENV=production` overrides the `npm run dev` formatting default. Inject the debug callback into the match service and emit only fixed event names without match data.

Keep validators independent of runtime environment access. Registration only needs the shared settings. Use fixed events in `src/logger.js` and test any new diagnostic fields with synthetic inputs. Never pass arbitrary error messages, stack traces, URLs, configuration objects, payloads or player moves to the logger. `LOG_LEVEL` defaults to `INFO` and accepts `DEBUG`, `INFO`, `WARN` or `ERROR`.

## Working on game rules

- Only `app.js` reads `ALLOW_SELF_CHALLENGES` (default `false`). Enforce this policy in `src/matches.js` before storing a match or scheduling a timer. Resolve opponents and reject unrelated bots in `src/discord/interactions.js`. Preserve bot play when the opponent is omitted or the application is selected. Use synthetic resolved users in offline tests.

- Only `app.js` reads `CHALLENGE_TIMEOUT_SECONDS` (1–840 seconds, default 300). Keep one cancellable timer per multiplayer round in `src/matches.js`. Enforce deadlines with the monotonic clock. Capture the wall-clock deadline in milliseconds at match creation and round down to whole seconds once for both Discord messages. Check the deadline and actor before any transition. The opponent plays or declines and the challenger withdraws. Remove the match synchronously and cancel the timer before awaiting Discord.
- Use `matches.abort` for failed invitation publication and reserve `matches.cancel` for player withdrawals. Preserve terminal outcomes on late failures. Never retry a failed rematch automatically or reopen its consumed offer.
- Route `/challenge` (optional opponent only) and the user context command through the same private picker. Validate the opponent before opening it. Only the challenger can choose or cancel. Clear unused pickers after five minutes and start a match only on a valid selection. Keep multiplayer results public.
- Keep bot results, Play Again and Back in one ephemeral message. Use fresh component IDs on each update and one cancellable five-minute inactivity timer per private message. Back and expiry preserve the latest result without starting a match. Remove controls on expiry.
- Offer Rematch only on completed multiplayer results, including draws. Keep the original five-minute deadline for both private pickers. Only the first valid submission claims the offer and starts a fresh match. Cancel leaves the offer available. Clear the public button without rewriting the result.
- Keep gameplay text formatting in `src/discord/messages.js`. Pass explicit outcomes and deadlines. Keep the challenger's move out of public invitation inputs.
- Keep Discord edits in `src/discord/interactions.js`. Send **Withdraw Challenge** only in the private original response and publish the invitation after acknowledgement. Never expose the selected move publicly until completion. Remove the original controls from both messages on every terminal action. Test with an injected clock, scheduler and simulated REST requests.

- Keep Rock Paper Scissors moves and scoring in `src/games/rock-paper-scissors.js`. Use lowercase move identifiers in the rules and move controls. Keep component construction and parsing together in `src/discord/components.js`. Resolve button and menu indices against the registered strategy's moves. Test each generated control through the parser. Keep permissions and lifecycle checks outside the component module.
- Follow the game strategy contract in README.md. Each dependency-free strategy in `src/games/` exposes `name`, `moves` and a pure `resolve(first, second)` function. Register it in `src/games/index.js`.
- Keep random bot move selection and match state in `src/matches.js`. Pass both moves explicitly to `resolve`. Return `{ winner: null }` for a draw or a zero-based winner index and a verb for a win, such as `{ winner: 0, verb: 'covers' }`.
- Cover all nine ordered Rock Paper Scissors move pairs in `test/games.test.js`, including three draws and each winning combination in both orders.
- Test simulated interactions and command payloads in `test/interactions.test.js`. Import the command builder from `src/discord/commands.js`. Never import the root deployment script or server in tests.
