import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/logger.js';

test('Discord diagnostic fields must be approved values on a Discord failure event', () => {
  const { logger, entries } = capture();
  logger.error('registrationFailed', {
    operation: 'private', kind: 'private', status: 999, retryAfterSeconds: 5,
  });
  logger.warn('cleanupFailed', { status: 429, retryAfterSeconds: 'private' });
  logger.error('startupFailed', { operation: 'updateConfirmation', kind: 'network', status: 403 });
  assert.deepEqual(entries.map(({ level, timestamp, message, ...fields }) => fields), [
    {}, { status: 429 }, {},
  ]);
});

test('development formats the same safe fields and retains severity filtering', () => {
  for (const runtime of [{ npmScript: 'dev' }, { nodeEnv: 'development' }]) {
    const lines = [];
    const collect = line => lines.push(line);
    const output = { debug: collect, info: collect, warn: collect, error: collect };
    const logger = createLogger('DEBUG', output, runtime);
    logger.debug('challengeCreated', { move: 'private' });
    logger.info('listening', { port: 3000 });
    logger.warn('expirationFailed');
    logger.error('invalidConfig', { setting: 'PORT', value: 'private' });
    logger.error('startupFailed', { code: 'private' });
    createLogger('INFO', output, runtime).debug('matchCompleted');
    assert.deepEqual(lines.map(line => line.replace(/^\[\d{4}-\d\d-\d\dT[\d:.]+Z\] /, '')), [
      '[DEBUG] Challenge created',
      '[INFO] Server started port=3000',
      '[WARN] Could not update an expired challenge message.',
      '[ERROR] Invalid configuration setting=PORT',
      '[ERROR] Server startup failed',
    ]);
  }
});

test('production stays JSON even when launched with the dev script', () => {
  for (const runtime of [{ nodeEnv: 'production', npmScript: 'dev' }, { npmScript: 'start' }]) {
    const lines = [];
    const logger = createLogger('DEBUG', { debug: line => lines.push(line) }, runtime);
    logger.debug('matchCompleted', { player: 'private' });
    assert.equal(JSON.parse(lines[0]).message, 'Match completed');
    assert.doesNotMatch(lines[0], /private/);
  }
});

function capture(level) {
  const entries = [];
  const output = {};
  for (const method of ['debug', 'info', 'warn', 'error']) {
    output[method] = line => {
      const entry = JSON.parse(line);
      assert.equal(entry.level, method.toUpperCase());
      assert.equal(new Date(entry.timestamp).toISOString(), entry.timestamp);
      entries.push(entry);
    };
  }
  return { logger: createLogger(level, output), entries };
}

test('aborted invitations and player withdrawals have distinct fixed diagnostics', () => {
  const { logger, entries } = capture('DEBUG');
  logger.debug('challengeAborted', { details: 'private' });
  logger.debug('challengeCancelled');
  assert.deepEqual(entries.map(entry => entry.message), [
    'Challenge aborted after invitation failure', 'Challenge withdrawn',
  ]);
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});

test('logging thresholds filter lower levels and default to INFO', () => {
  const levels = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
  for (const level of [undefined, ...levels]) {
    const { logger, entries } = capture(level);
    logger.debug('configured');
    logger.info('listening', { port: 3000 });
    logger.warn('cleanupFailed');
    logger.error('startupFailed');
    assert.deepEqual(entries.map(entry => entry.level), levels.slice(levels.indexOf(level ?? 'INFO')));
  }
  assert.throws(() => createLogger('unknown'), /LOG_LEVEL/);
});

test('only approved fields and values appear in diagnostics', () => {
  const { logger, entries } = capture();
  logger.info('listening', { port: 3000, move: 'rock', details: 'private' });
  logger.error('invalidConfig', { setting: 'PUBLIC_KEY', value: 'private' });
  logger.error('startupFailed', { code: 'EADDRINUSE', error: new Error('private') });
  logger.error('startupFailed', { code: 'private' });
  logger.error('invalidConfig', { setting: 'private' });
  logger.info('listening', { port: 'private' });
  logger.error('private');
  assert.equal(entries.length, 6);
  assert.equal(entries[0].port, 3000);
  assert.equal(entries[1].setting, 'PUBLIC_KEY');
  assert.equal(entries[2].code, 'EADDRINUSE');
  assert.doesNotMatch(JSON.stringify(entries), /private|rock|stack/);
});
