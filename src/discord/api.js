function send(endpoint, options) {
  return fetch('https://discord.com/api/v10/' + endpoint, {
    ...options,
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });
}

function httpFailure(status) {
  switch (status) {
    case 400: return 'badRequest';
    case 401: return 'unauthorized';
    case 403: return 'forbidden';
    case 404: return 'notFound';
    case 429: return 'rateLimited';
    default: return status >= 500 ? 'server' : 'http';
  }
}

export class DiscordApiError extends Error {
  constructor(kind, status, retryAfterSeconds) {
    // Never retain a fetch error, URL or response body. They may contain secrets.
    super('Discord request failed');
    this.name = 'DiscordApiError';
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function discardBody(response) {
  // Releasing an unused stream must not change the outcome of an acknowledged write.
  try {
    await response.body?.cancel();
  } catch {
    // A closed or interrupted stream may already be unavailable.
  }
}

async function responseError(response, signal) {
  const { status } = response;
  let kind = httpFailure(status);
  let retryAfterSeconds;
  if (status === 404) {
    // Only Discord code 10008 confirms the message itself is gone.
    try {
      const details = await response.json();
      if (details?.code === 10008) kind = 'unknownMessage';
    } catch {
      // A missing or malformed body cannot establish which resource was absent.
      if (signal.aborted) kind = 'timeout';
    }
  } else {
    if (status === 429) {
      const delay = response.headers.get('Retry-After');
      if (/^\d+(\.\d+)?$/.test(delay) && Number.isFinite(Number(delay))) {
        retryAfterSeconds = Number(delay);
      }
    }
    await discardBody(response);
  }
  return new DiscordApiError(kind, status, retryAfterSeconds);
}

export function createDiscordRequest(transport, timeoutSignal = ms => AbortSignal.timeout(ms)) {
  return async (endpoint, { method, body, responseType = 'none' }) => {
    if (responseType !== 'none' && responseType !== 'json') throw new TypeError('Invalid response type');
    const signal = timeoutSignal(5000);
    const options = { method, body: JSON.stringify(body), signal };
    let response;
    try {
      response = await transport(endpoint, options);
    } catch {
      throw new DiscordApiError(signal.aborted ? 'timeout' : 'network');
    }
    if (!response.ok) throw await responseError(response, signal);
    if (responseType === 'none') return discardBody(response);

    // Fetch resolves at the headers. The same deadline also covers reading the JSON body.
    try {
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw new DiscordApiError('timeout', response.status);
      const kind = error instanceof SyntaxError ? 'invalidResponse' : 'network';
      throw new DiscordApiError(kind, response.status);
    }
  };
}

export const DiscordRequest = createDiscordRequest(send);

export async function publishMessage(request, endpoint, body) {
  const message = await request(endpoint, { method: 'POST', body, responseType: 'json' });
  if (typeof message?.id !== 'string' || !/^\d+$/.test(message.id)) {
    throw new DiscordApiError('invalidResponse');
  }
  return message.id;
}

export function failureFields(error, operation) {
  if (!(error instanceof DiscordApiError)) return { operation, kind: 'unexpected' };
  const { kind, status, retryAfterSeconds } = error;
  return { operation, kind, status, retryAfterSeconds };
}

// Cleanup happens after acknowledgement. A failure must never replay the interaction.
export async function updateMessage(request, endpoint, options, operation, logger) {
  try {
    await request(endpoint, { ...options, responseType: 'none' });
  } catch (error) {
    const fields = failureFields(error, operation);
    if (fields.kind === 'unknownMessage') return;
    const event = operation === 'expireChallenge' ? 'expirationFailed' : 'cleanupFailed';
    if (fields.status === 400 || fields.status === 401) logger.error(event, fields);
    else logger.warn(event, fields);
  }
}
