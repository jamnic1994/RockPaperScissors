import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Readable } from 'node:stream';
import express from 'express';
import { InteractionResponseFlags, InteractionType } from 'discord-interactions';
import { interactionRoute } from '../src/discord/route.js';
import { createLogger } from '../src/logger.js';

// Exercise the real verifier and Express middleware without opening a listening socket.
const keys = generateKeyPairSync('ed25519');
const publicKey = Buffer.from(keys.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex');
const component = { type: InteractionType.MESSAGE_COMPONENT, token: 'synthetic', message: { id: '42' } };
const success = { type: 4, data: { content: 'Done' } };

async function simulate({ body = component, signed = true, handle, request, partial = false } = {}) {
  const bytes = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const timestamp = '1234567890';
  const headers = { 'content-length': String(bytes.length), 'content-type': 'application/json' };
  if (signed) {
    headers['x-signature-timestamp'] = timestamp;
    const signedBytes = signed === 'invalid' ? Buffer.from('different') : bytes;
    const message = Buffer.concat([Buffer.from(timestamp), signedBytes]);
    headers['x-signature-ed25519'] = sign(null, message, keys.privateKey).toString('hex');
  }
  const req = Object.assign(Readable.from([bytes]), {
    method: 'POST', url: '/interactions', headers,
    header: name => headers[name.toLowerCase()],
  });
  const events = [];
  const log = line => events.push(JSON.parse(line));
  const logger = createLogger('INFO', { warn: log, error: log });
  const router = express.Router();
  let calls = 0;
  const replies = [];
  const dispatch = interaction => {
    calls++;
    return handle(interaction);
  };
  router.post('/interactions', interactionRoute({ appId: '1', publicKey, handle: dispatch, request, logger }));
  const status = await new Promise((resolve, reject) => {
    const res = {
      locals: {}, statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      setHeader() {},
      send(value) {
        replies.push(value);
        this.headersSent = true;
        if (partial) throw new Error('private write error');
        this.end();
      },
      end(value) {
        if (value !== undefined) replies.push(value);
        this.headersSent = this.writableEnded = true;
        // Allow immediately rejected cleanup promises to settle after acknowledgement.
        setImmediate(() => resolve(this.statusCode));
      },
    };
    router(req, res, () => reject(new Error('Unhandled route result')));
  });
  return { status, replies, calls, events };
}

test('missing and invalid signatures are rejected before JSON parsing or dispatch', async () => {
  for (const signed of [false, 'invalid']) {
    const result = await simulate({ signed, body: '{invalid' });
    assert.equal(result.status, 401);
    assert.equal(result.calls, 0);
    assert.deepEqual(result.events, []);
  }
});

test('oversized bodies are rejected before dispatch', async () => {
  const result = await simulate({ signed: false, body: 'x'.repeat(1024 * 1024 + 1) });
  assert.equal(result.status, 413);
  assert.equal(result.calls, 0);
  assert.deepEqual(result.replies, []);
});

test('signed PING is acknowledged without dispatching a match', async () => {
  const result = await simulate({ body: { type: InteractionType.PING } });
  assert.deepEqual(JSON.parse(result.replies[0]), { type: 1 });
  assert.equal(result.calls, 0);
});

test('signed invalid JSON returns an empty 400 without exposing parser details', async () => {
  const result = await simulate({ body: '{private' });
  assert.deepEqual(result, { status: 400, replies: [], calls: 0, events: [] });
});

test('missing edit metadata is rejected privately before changing state', async () => {
  for (const body of [{ ...component, message: undefined }, { ...component, token: '' }]) {
    const result = await simulate({ body });
    assert.equal(result.calls, 0);
    assert.equal(result.replies[0].data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.deepEqual(result.events, []);
  }
});

test('throws and rejected promises return one safe private response', async () => {
  for (const handle of [
    () => { throw new Error('private details'); },
    async () => { throw new Error('private rejection'); },
    () => Promise.reject('route'),
  ]) {
    const result = await simulate({ handle });
    assert.equal(result.status, 200);
    assert.equal(result.replies.length, 1);
    assert.equal(result.replies[0].data.flags, InteractionResponseFlags.EPHEMERAL);
    assert.match(result.replies[0].data.content, /try again/i);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].level, 'ERROR');
    assert.doesNotMatch(JSON.stringify(result), /private|synthetic|stack/);
  }
});

test('a partial write is ended without sending a second response', async () => {
  const result = await simulate({ handle: () => ({ response: success }), partial: true });
  assert.deepEqual(result.replies, [success]);
  assert.match(result.events[0].message, /after acknowledgement/);
});

test('failed cleanup leaves the original acknowledgement intact', async () => {
  const result = await simulate({
    handle: () => ({ response: success, cleanup: { method: 'DELETE' } }),
    request: async () => { throw new Error('private cleanup details'); },
  });
  assert.deepEqual(result.replies, [success]);
  assert.equal(result.events[0].operation, 'deleteInvitation');
  assert.equal(result.events[0].level, 'WARN');
  assert.doesNotMatch(JSON.stringify(result), /private|synthetic/);
});

test('an unexpected exception after acknowledgement cannot trigger a fallback reply', async () => {
  const result = await simulate({
    handle: () => ({
      response: success,
      cleanup: { get method() { throw new Error('private details'); } },
    }),
  });
  assert.deepEqual(result.replies, [success]);
  assert.equal(result.events.length, 1);
  assert.match(result.events[0].message, /after acknowledgement/);
  assert.doesNotMatch(JSON.stringify(result), /private|synthetic/);
});
