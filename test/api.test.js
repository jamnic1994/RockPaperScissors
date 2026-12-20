import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiscordRequest, DiscordApiError, failureFields, publishMessage, updateMessage } from '../src/discord/api.js';
import { createLogger } from '../src/logger.js';

const edit = { method: 'PATCH', body: { components: [] } };

test('successful edits use the five-second deadline and accept an empty response', async () => {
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
  assert.equal(await request('example', edit), undefined);
});

for (const method of ['PUT', 'PATCH']) {
  test(`${method} releases the unused success body without parsing it`, async () => {
    let cancelled = 0;
    const response = new Response(new ReadableStream({
      cancel() { cancelled++; },
    }));
    const request = createDiscordRequest(() => response);
    assert.equal(await request('example', { method, responseType: 'none' }), undefined);
    assert.equal(cancelled, 1);
  });
}

test('discarding an interrupted body preserves the original success or HTTP error', async () => {
  const request = createDiscordRequest((_, { method }) => ({
    ok: method === 'PUT',
    status: method === 'PUT' ? 200 : 503,
    body: { async cancel() { throw new Error('private details'); } },
  }));
  await request('example', { method: 'PUT' });
  await assert.rejects(request('example', edit), { kind: 'server', status: 503 });
});

test('publication reads the returned message ID without exposing the remaining fields', async () => {
  const response = new Response('{"id":"123456789012345678","content":"private"}');
  const request = createDiscordRequest(() => response);
  assert.equal(await publishMessage(request, 'example', {}), '123456789012345678');
  assert.equal(response.bodyUsed, true);
});

test('publication rejects missing or invalid IDs without repeating the write', async () => {
  for (const body of [null, {}, { id: 42 }, { id: '' }, { id: 'private/path' }]) {
    let attempts = 0;
    const request = createDiscordRequest(() => {
      attempts++;
      return new Response(JSON.stringify(body));
    });
    await assert.rejects(publishMessage(request, 'example', {}), { kind: 'invalidResponse' });
    assert.equal(attempts, 1);
  }
});

test('malformed or empty JSON on success is a sanitised invalid response', async () => {
  for (const response of [new Response('private body'), new Response(null, { status: 204 })]) {
    const request = createDiscordRequest(() => response);
    await assert.rejects(publishMessage(request, 'private endpoint', {}), error => {
      assert.ok(error instanceof DiscordApiError);
      assert.equal(error.kind, 'invalidResponse');
      assert.equal(error.status, response.status);
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(JSON.stringify(error) + error.stack, /private/);
      return true;
    });
  }
});

for (const kind of ['timeout', 'network']) {
  test(`a ${kind} while reading successful JSON uses the original deadline and never retries`, async () => {
    const controller = new AbortController();
    let deadlines = 0;
    let attempts = 0;
    let requestSignal;
    const request = createDiscordRequest((_, { signal }) => {
      attempts++;
      requestSignal = signal;
      return {
        ok: true, status: 200,
        async json() {
          if (kind === 'timeout') controller.abort();
          throw new Error('private body failure');
        },
      };
    }, ms => {
      deadlines++;
      assert.equal(ms, 5000);
      return controller.signal;
    });
    await assert.rejects(publishMessage(request, 'example', {}), { kind, status: 200 });
    assert.equal(requestSignal, controller.signal);
    assert.equal(deadlines, 1);
    assert.equal(attempts, 1);
  });
}

test('an unsupported response type fails before sending a write', async () => {
  const request = createDiscordRequest(assert.fail);
  await assert.rejects(request('example', { ...edit, responseType: 'other' }), TypeError);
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
    await updateMessage(request, 'private endpoint', edit, operation, logger);
  }
  await cleanup(404, 10008, 'updateInvitation');
  await cleanup(404, 10008, 'expireChallenge');
  assert.equal(entries.length, 0);
  await cleanup(404, 10015, 'updateInvitation');
  await cleanup(401, 0, 'updateConfirmation');
  await cleanup(429, 0, 'expireChallenge', '4');
  await cleanup(429, 0, 'expireChallenge', 'private');
  assert.deepEqual(entries.map(e => [e.level, e.operation, e.kind, e.status, e.retryAfterSeconds]), [
    ['WARN', 'updateInvitation', 'notFound', 404, undefined],
    ['ERROR', 'updateConfirmation', 'unauthorized', 401, undefined],
    ['WARN', 'expireChallenge', 'rateLimited', 429, 4],
    ['WARN', 'expireChallenge', 'rateLimited', 429, undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});
