export const levels = Object.freeze(['DEBUG', 'INFO', 'WARN', 'ERROR']);

// Only predefined events can supply log text. Never serialize a caller's context object.
const messages = {
  configured: 'Configuration validated',
  listening: 'Server started',
  registered: 'Global commands registered',
  challengeCreated: 'Challenge created',
  challengeDeclined: 'Challenge declined',
  challengeCancelled: 'Challenge withdrawn',
  challengeAborted: 'Challenge aborted after invitation failure',
  invitationFailed: 'Could not publish the challenge invitation.',
  moveSubmitted: 'Move submitted',
  matchCompleted: 'Match completed',
  playAgainRequested: 'Play again requested',
  rematchRequested: 'Rematch requested',
  rematchInitiated: 'Rematch initiated',
  replayExpired: 'Replay expired',
  botMatchCompleted: 'Bot match completed',
  challengeExpired: 'Challenge expired',
  timerCancelled: 'Expiration timer cancelled',
  invalidConfig: 'Invalid configuration',
  startupFailed: 'Server startup failed',
  verificationFailed: 'Could not verify the interaction request.',
  interactionFailed: 'Could not process the interaction.',
  afterResponseFailed: 'Interaction processing failed after acknowledgement.',
  registrationFailed: 'Command registration failed',
  cleanupFailed: 'Could not update the previous challenge message.',
  expirationFailed: 'Could not update an expired challenge message.',
};

const settings = new Set([
  'APP_ID', 'PUBLIC_KEY', 'DISCORD_TOKEN', 'PORT', 'LOG_LEVEL',
  'ALLOW_SELF_CHALLENGES', 'CHALLENGE_TIMEOUT_SECONDS',
]);

const discordEvents = new Set(['registrationFailed', 'cleanupFailed', 'expirationFailed', 'invitationFailed']);
const operations = new Set(['clearRematch', 'registerCommands', 'publishInvitation', 'updateInvitation', 'updateConfirmation', 'expireChallenge']);
const failures = new Set([
  'badRequest', 'unauthorized', 'forbidden', 'notFound', 'unknownMessage', 'rateLimited',
  'server', 'http', 'timeout', 'network', 'invalidResponse', 'unexpected',
]);

function addDiscordFields(entry, { operation, kind, status, retryAfterSeconds }) {
  if (operations.has(operation)) entry.operation = operation;
  if (failures.has(kind)) entry.kind = kind;
  if (Number.isInteger(status) && status >= 100 && status <= 599) entry.status = status;
  if (status === 429 && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    entry.retryAfterSeconds = retryAfterSeconds;
  }
}

function consoleLine({ timestamp, level, message, ...fields }) {
  const details = Object.entries(fields).map(([key, value]) => `${key}=${value}`);
  return [`[${timestamp}]`, `[${level}]`, message, ...details].join(' ');
}

export function createLogger(level = 'INFO', output = console, { nodeEnv, npmScript } = {}) {
  const development = nodeEnv === 'development' || (!nodeEnv && npmScript === 'dev');
  const threshold = levels.indexOf(level);
  if (threshold < 0) throw new RangeError('Invalid LOG_LEVEL');

  function write(severity, event, fields = {}) {
    if (levels.indexOf(severity) < threshold || !Object.hasOwn(messages, event)) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level: severity,
      message: messages[event],
    };
    if (event === 'invalidConfig' && settings.has(fields.setting)) entry.setting = fields.setting;
    if (discordEvents.has(event)) addDiscordFields(entry, fields);
    if (event === 'listening' && Number.isInteger(fields.port) && fields.port > 0 && fields.port <= 65535) {
      entry.port = fields.port;
    }
    if (event === 'startupFailed' && ['EADDRINUSE', 'EACCES'].includes(fields.code)) {
      entry.code = fields.code;
    }
    // Both formats use the same sanitized entry, including in DEBUG mode.
    output[severity.toLowerCase()](development ? consoleLine(entry) : JSON.stringify(entry));
  }

  return {
    debug: (event, fields) => write('DEBUG', event, fields),
    info: (event, fields) => write('INFO', event, fields),
    warn: (event, fields) => write('WARN', event, fields),
    error: (event, fields) => write('ERROR', event, fields),
  };
}
