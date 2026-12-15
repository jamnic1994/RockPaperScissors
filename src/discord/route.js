import express from 'express';
import { InteractionType, verifyKeyMiddleware } from 'discord-interactions';
import { updateMessage } from './api.js';
import { notice } from './interactions.js';

export function interactionRoute({ appId, publicKey, handle, request, logger }) {
  const verify = verifyKeyMiddleware(publicKey);

  // Give the verifier the original bytes so its promise covers JSON parsing too.
  // Express 4 needs rejected promises forwarded explicitly.
  const rawBody = express.raw({ type: () => true, inflate: false, limit: '1mb' });
  function authenticate(req, res, next) {
    if (!Buffer.isBuffer(req.body)) return res.status(401).end();
    return verify(req, res, next).catch(next);
  }

  async function respond(req, res) {
    const interaction = req.body;
    const component = interaction.type === InteractionType.MESSAGE_COMPONENT;
    const messageId = interaction.message?.id;
    // Validate the metadata needed for later edits before changing match state.
    if (typeof interaction.token !== 'string' || !interaction.token.trim() ||
        (component && (typeof messageId !== 'string' || !/^\d+$/.test(messageId)))) {
      return res.send(notice('Invalid interaction. Please try again.').response);
    }

    const { response, cleanup } = await handle(interaction);
    res.send(response);
    if (!cleanup) return;

    const endpoint = `webhooks/${appId}/${interaction.token}/messages/${messageId}`;
    const operation = cleanup.method === 'DELETE' ? 'deleteInvitation' : 'clearMenu';
    await updateMessage(request, endpoint, cleanup, operation, logger);
  }

  function dispatch(req, res, next) {
    res.locals.verified = true;
    // Never forward a raw rejection, which may contain a webhook URL or Express control strings.
    return respond(req, res).catch(() => next(new Error('Interaction failed')));
  }

  // Express identifies error middleware by its four parameters.
  function onError(error, req, res, next) {
    if (res.headersSent || res.writableEnded || res.destroyed) {
      logger.error('afterResponseFailed');
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }
    if (!res.locals.verified) {
      if (error instanceof SyntaxError) return res.status(400).end();
      if ([400, 413, 415].includes(error.status)) return res.status(error.status).end();
      logger.error('verificationFailed');
      return res.status(500).end();
    }
    logger.error('interactionFailed');
    res.status(200).send(notice('Something went wrong while processing your request. Please try again.').response);
  }

  return [rawBody, authenticate, dispatch, onError];
}
