import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigurationError, registrationConfig, serverConfig } from '../src/config.js';

const common = { APP_ID: '123456789012345678', DISCORD_TOKEN: 'synthetic' };
const valid = { ...common, PUBLIC_KEY: 'ab'.repeat(32) };

test('registration needs only shared settings and never returns the credential', () => {
  assert.deepEqual(registrationConfig(common), { appId: common.APP_ID, logLevel: 'INFO' });
});

test('server preserves default port, logging level and match policy', () => {
  assert.deepEqual(serverConfig(valid), {
    appId: common.APP_ID, publicKey: valid.PUBLIC_KEY, port: 3000, logLevel: 'INFO',
    matches: { timeoutSeconds: 300, allowSelfChallenges: false },
  });
});

test('server normalizes configured values and accepts port boundaries', () => {
  for (const port of [1, 65535]) {
    const config = serverConfig({
      ...valid, PORT: String(port), LOG_LEVEL: 'WARN',
      CHALLENGE_TIMEOUT_SECONDS: '840', ALLOW_SELF_CHALLENGES: 'true',
    });
    assert.equal(config.port, port);
    assert.equal(config.logLevel, 'WARN');
    assert.deepEqual(config.matches, { timeoutSeconds: 840, allowSelfChallenges: true });
  }
});

for (const [setting, invalid] of Object.entries({
  APP_ID: [undefined, '', 'abc', '0', '18446744073709551616'],
  PUBLIC_KEY: [undefined, '', 'ff', 'z'.repeat(64)],
  DISCORD_TOKEN: [undefined, '', '   '],
  PORT: ['', '0', '-1', '1.5', '65536', '80abc'],
  LOG_LEVEL: ['', 'info', 'TRACE'],
  CHALLENGE_TIMEOUT_SECONDS: ['0', '841'],
  ALLOW_SELF_CHALLENGES: ['yes', '0'],
})) {
  test(`invalid ${setting} reports only the setting name`, () => {
    for (const value of invalid) {
      assert.throws(() => serverConfig({ ...valid, [setting]: value }), error => {
        assert.ok(error instanceof ConfigurationError);
        assert.equal(error.message, `Missing or invalid ${setting}`);
        assert.deepEqual(Object.keys(error), ['setting']);
        return true;
      });
    }
  });
}
