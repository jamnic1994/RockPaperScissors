import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiscordRequest, DiscordApiError, failureFields, updateMessage } from '../src/discord/api.js';
import { createLogger } from '../src/logger.js';

const edit = { method: 'PATCH', body: { components: [] } };

test('successful edits use the five-second deadline and return the original response', async () => {
  const response = new Response(null, { status: 204 });
  const signal = new AbortController().signal;
  const request = createDiscordRequest((endpoint, options) => {
    assert.equal(endpoint, 'example');
    assert.deepEqual(options, { method: 'PATCH', body: '{"components":[]}', signal });
    return response;
  }, ms => {
    assert.equal(ms, 5000);
    return signal;
  });
  assert.equal(await request('example', edit), response);
});

for (const [status, kind] of [
  [400, 'badRequest'], [401, 'unauthorized'], [403, 'forbidden'], [404, 'notFound'],
  [409, 'http'], [429, 'rateLimited'], [503, 'server'],
]) {
  test(`HTTP ${status} is classified without leaking request or response details`, async () => {
    let attempts = 0;
    const request = createDiscordRequest(() => {
      attempts++;
      return new Response('private response', { status, headers: { 'Retry-After': '2.5' } });
    });
    await assert.rejects(request('private endpoint', edit), error => {
      assert.ok(error instanceof DiscordApiError);
      assert.deepEqual(failureFields(error, 'registerCommands'), {
        operation: 'registerCommands', kind, status, retryAfterSeconds: status === 429 ? 2.5 : undefined,
      });
      assert.doesNotMatch(JSON.stringify(error) + error.message, /private/);
      return true;
    });
    assert.equal(attempts, 1);
  });
}

test('a timed-out request aborts the transport without waiting for a real timer', async () => {
  const controller = new AbortController();
  const request = createDiscordRequest((endpoint, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), () => controller.signal);
  const pending = request('example', edit);
  controller.abort();
  await assert.rejects(pending, { name: 'DiscordApiError', kind: 'timeout' });
});

test('network errors discard the original exception and endpoint', async () => {
  const request = createDiscordRequest(async () => { throw new Error('private transport details'); });
  await assert.rejects(request('private endpoint', edit), error => {
    assert.equal(error.kind, 'network');
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(JSON.stringify(error) + error.stack, /private/);
    return true;
  });
});

test('a timeout reading a 404 body cannot be mistaken for a deleted message', async () => {
  const controller = new AbortController();
  const request = createDiscordRequest(() => ({
    ok: false,
    status: 404,
    async json() {
      controller.abort();
      throw new Error('private response details');
    },
  }), () => controller.signal);
  await assert.rejects(request('example', edit), { kind: 'timeout', status: 404 });
});

test('cleanup ignores only confirmed missing messages and logs other failures safely', async () => {
  const entries = [];
  const capture = line => entries.push(JSON.parse(line));
  const logger = createLogger('INFO', { warn: capture, error: capture });
  async function cleanup(status, code, operation, delay) {
    const request = createDiscordRequest(() => new Response(JSON.stringify({ code }), {
      status, headers: { 'Retry-After': delay },
    }));
    const options = operation === 'deleteInvitation' ? { method: 'DELETE' } : edit;
    await updateMessage(request, 'private endpoint', options, operation, logger);
  }
  await cleanup(404, 10008, 'deleteInvitation');
  await cleanup(404, 10008, 'expireChallenge');
  assert.equal(entries.length, 0);
  await cleanup(404, 10015, 'deleteInvitation');
  await cleanup(401, 0, 'clearMenu');
  await cleanup(429, 0, 'expireChallenge', '4');
  await cleanup(429, 0, 'expireChallenge', 'private');
  assert.deepEqual(entries.map(e => [e.level, e.operation, e.kind, e.status, e.retryAfterSeconds]), [
    ['WARN', 'deleteInvitation', 'notFound', 404, undefined],
    ['ERROR', 'clearMenu', 'unauthorized', 401, undefined],
    ['WARN', 'expireChallenge', 'rateLimited', 429, 4],
    ['WARN', 'expireChallenge', 'rateLimited', 429, undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});
