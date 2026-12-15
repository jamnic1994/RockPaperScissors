import { levels } from './logger.js';

export class ConfigurationError extends RangeError {
  constructor(setting) {
    super(`Missing or invalid ${setting}`);
    this.setting = setting;
  }
}

function integer(value, setting, maximum) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > maximum) {
    throw new ConfigurationError(setting);
  }
  return Number(value);
}

export function matchOptions(timeoutSeconds = 300, allowSelfChallenges = false) {
  if (![true, false, 'true', 'false'].includes(allowSelfChallenges)) {
    throw new ConfigurationError('ALLOW_SELF_CHALLENGES');
  }
  return {
    // Leave one minute for edits within Discord's 15-minute interaction window.
    timeoutSeconds: integer(timeoutSeconds, 'CHALLENGE_TIMEOUT_SECONDS', 840),
    allowSelfChallenges: allowSelfChallenges === true || allowSelfChallenges === 'true',
  };
}

// Command registration needs no signature verification or gameplay settings.
export function registrationConfig({ APP_ID, DISCORD_TOKEN, LOG_LEVEL = 'INFO' }) {
  if (typeof APP_ID !== 'string' || !/^[1-9]\d{0,19}$/.test(APP_ID) || BigInt(APP_ID) >= 2n ** 64n) {
    throw new ConfigurationError('APP_ID');
  }
  if (typeof DISCORD_TOKEN !== 'string' || !DISCORD_TOKEN.trim()) {
    throw new ConfigurationError('DISCORD_TOKEN');
  }
  if (!levels.includes(LOG_LEVEL)) throw new ConfigurationError('LOG_LEVEL');
  return { appId: APP_ID, logLevel: LOG_LEVEL };
}

export function serverConfig(env) {
  const common = registrationConfig(env);
  if (typeof env.PUBLIC_KEY !== 'string' || !/^[a-f\d]{64}$/i.test(env.PUBLIC_KEY)) {
    throw new ConfigurationError('PUBLIC_KEY');
  }
  return {
    ...common,
    publicKey: env.PUBLIC_KEY,
    port: integer(env.PORT ?? 3000, 'PORT', 65535),
    matches: matchOptions(env.CHALLENGE_TIMEOUT_SECONDS, env.ALLOW_SELF_CHALLENGES),
  };
}
