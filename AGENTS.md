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
| `app.js` | Express entry point, `POST /interactions`, slash commands, buttons, select menus and in-memory games. |
| `commands.js` | Defines `/challenge` and registers global commands immediately on import. |
| `game.js` | Move definitions, shuffled menu options, outcome calculation and result formatting. |
| `utils.js` | Discord REST requests, global registration helper, random bot moves, emoji and capitalisation helpers. |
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
| Check syntax offline | `node --check app.js && node --check commands.js && node --check game.js && node --check utils.js` | Parses the root modules without executing them. |
| Discover and run tests offline | `node --test` | Uses Node's built-in test runner. No tests or `npm test` script currently exist. Zero discovered tests provide no gameplay coverage. |
| Deploy slash commands | `npm run register` | Runs `node commands.js`. Replaces **all global commands** for the configured application with `ALL_COMMANDS`, currently only `/challenge`. |

Run registration only for initial setup or intentional command changes. Never import `commands.js` in tests. Starting the server does not register commands.

## Working on game rules

Currently `getResult` returns a Discord-formatted string, and `game.js` imports `utils.js`, which loads runtime configuration. When changing scoring, isolate the pure calculation in a dependency-free module and test it directly with `node:test`. Cover all nine ordered move pairs using the lowercase values sent by the command and select menu. The current rules use capitalised keys, which causes incorrect draws.
