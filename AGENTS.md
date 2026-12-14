# Rock Paper Scissors contributor guide

These instructions apply to the entire repository.

## Strict rules

1. Never commit or push directly to `main`. Base all work on `develop`. Start each new task on a feature branch from the latest `origin/develop` and target `develop` in pull requests.
2. Never read, print, log, or commit `.env`, `config.json`, or Discord tokens. Leave credentials to the runtime. Avoid environment dumps, raw interaction payloads and authorization headers. Stage only intended files.
3. Keep pure Rock Paper Scissors rules decoupled from Discord interaction handlers. Determine outcomes from explicit moves alone. Keep Discord IDs, mentions, HTTP requests, credentials and random move selection outside the outcome calculation. Tests must run offline without starting the server or registering commands.

## Runtime and repository layout

Use Node.js 18 or later and npm. The project uses JavaScript ES modules. There is no `discord.js` dependency or version. Express receives signed HTTP interactions through `discord-interactions` (declared `^4.0.0`, locked to `4.3.0`).

| Path | Purpose |
| --- | --- |
| `app.js` | Express entry point, signature verification and Discord message cleanup. |
| `commands.js` | Deploys global commands immediately on import. |
| `src/games/index.js` | Maps slash command names to game strategies for registration and play. |
| `src/games/rock-paper-scissors.js` | Pure move definitions and scoring. |
| `src/matches.js` | Bot move selection, opponent checks and in-memory match lifecycle. |
| `src/discord/` | Command builder (`commands.js`), interaction handler (`interactions.js`) and REST client (`api.js`). |
| `test/` | Offline rules and interaction tests using Node's built-in test runner. |
| `examples/` | Tutorial samples in `app.js`, `button.js`, `command.js`, `modal.js` and `selectMenu.js`. The server starts from the root `app.js`. |
| `package.json`, `package-lock.json` | Scripts, runtime requirements and dependency versions. |
| `renovate.json`, `.gitignore` | Dependency update settings and Git exclusions. |
| `README.md`, `AGENTS.md`, `LICENSE` | User setup, contributor instructions and MIT license. |

## Commands

Run from the repository root.

| Task | Command | Behaviour |
| --- | --- | --- |
| Install | `npm ci` | Installs locked dependencies. |
| Run | `npm start` | Runs `node app.js` on `PORT` (default 3000). |
| Develop | `npm run dev` | Runs `nodemon app.js` with automatic restarts. |
| Check syntax offline | `node --check app.js && node --check commands.js` | Parses the root modules without executing them. |
| Run tests offline | `npm test` or `node --test` | Exercises game rules and simulated interactions without loading runtime configuration. |
| Deploy slash commands | `npm run register` | Runs `node commands.js`. Replaces **all global commands** for the configured application with commands from the game registry, currently only `/challenge`. |

Run registration only for initial setup or intentional command changes. Never import `commands.js` in tests. Starting the server does not register commands.

## Working on game rules

Follow the game strategy contract in README.md. Keep game modules dependency-free and register them in `src/games/index.js`. Cover all nine ordered Rock Paper Scissors move pairs in offline tests. Use `src/discord/commands.js` for command payload tests. Never import the root deployment script or server in tests.
