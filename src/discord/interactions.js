import { InteractionType, InteractionResponseType as Response, InteractionResponseFlags } from 'discord-interactions';
import {
  moveControls, parseComponent, playAgainControls, rematchControls, selectedMove, withdrawControls,
} from './components.js';
import { userCommand } from './commands.js';
import * as messages from './messages.js';
import { failureFields, updateMessage } from './api.js';
import { createRematch, replayLifetimeMs } from '../replays.js';
import { createLogger } from '../logger.js';

function privateMessage(content, components = []) {
  const data = { content, flags: InteractionResponseFlags.EPHEMERAL };
  if (components.length) data.components = components;
  return { response: { type: Response.CHANNEL_MESSAGE_WITH_SOURCE, data } };
}

const closed = content => ({ content, components: [], allowed_mentions: { parse: [] } });
export const notice = text => privateMessage(text);
const hasText = value => typeof value === 'string' && value.trim().length > 0;

function resolveOpponent(option, users, appId) {
  // Only an omitted opponent or this application selects bot play.
  if (!option) return {};
  const id = option.value;
  if (id && id === appId) return {};

  const user = users?.[id];
  if (typeof id !== 'string' || !id.trim() || user?.id !== id) {
    return { error: "That player couldn't be found. Please select another opponent." };
  }
  if (user.bot) {
    return { error: "You can't challenge another bot. Choose a player or leave the opponent empty to play against me." };
  }
  return { opponent: id };
}

function scheduleExpiry(callback, delay) {
  const timer = setTimeout(callback, delay);
  timer.unref();
  return () => clearTimeout(timer);
}

export function createHandler(games, matches, appId, request, logger = createLogger(), {
  now = () => performance.now(), schedule = scheduleExpiry,
} = {}) {
  const privateViews = new Map();
  const rematches = new Map();
  // Keep Discord reply addresses outside match state and release them on every terminal action.
  const invitations = new Map();

  function edit(endpoint, content, operation) {
    return updateMessage(request, endpoint, { method: 'PATCH', body: closed(content) }, operation, logger);
  }

  async function updatePublic(invitation, content, operation) {
    // Withdrawal or expiration can win while Discord is still creating the public reply.
    const endpoint = await invitation.publicEndpoint;
    if (endpoint) await edit(endpoint, content, operation);
  }

  async function publish(id, player, webhook, invitation, body) {
    try {
      const response = await request(webhook, { method: 'POST', body });
      const { id: messageId } = await response.json();
      if (!hasText(messageId)) throw new Error('Missing invitation ID');
      return `${webhook}/messages/${messageId}`;
    } catch (error) {
      logger.error('invitationFailed', failureFields(error, 'publishInvitation'));
      if (invitations.get(id) !== invitation) return;
      const result = matches.abort(id, player);
      if (result.error) return;
      invitations.delete(id);
      await edit(invitation.privateEndpoint, messages.invitationFailure(invitation.rematch), 'updateConfirmation');
    }
  }

  function openPicker(id, data, player, token) {
    const context = data.type === 2 && data.name === userCommand;
    const game = games.get(context ? 'challenge' : data.name);
    if (!game || (!context && data.type !== undefined && data.type !== 1)) return notice('Unknown game.');

    const options = data.options === undefined ? [] : data.options;
    if (!Array.isArray(options) || options.length > (context ? 0 : 1) ||
        (options.length && (options[0]?.name !== 'opponent' || options[0].type !== 6))) {
      return notice('Invalid command options. Please try again.');
    }
    const target = context ? { value: data.target_id } : options[0];
    const { opponent, error } = resolveOpponent(target, data.resolved?.users, appId);
    if (error) return notice(error);
    const policyError = matches.opponentError(player, opponent);
    if (policyError) return notice(policyError);
    if (privateViews.has(id) || invitations.has(id) || rematches.has(id)) return notice('This challenge is already active.');

    return showPrivate(id, token, { player, game, opponent, mode: 'initial' });
  }

  function offerRematch(id, game, player, opponent, token) {
    // The finishing click gives us a fresh webhook even after a long challenge.
    const endpoint = `webhooks/${appId}/${token}/messages/@original`;
    const offer = createRematch(player, opponent, {
      now, schedule,
      onExpire() {
        logger.debug('replayExpired');
        return clearRematch(closeRematch(id), messages.rematchExpired);
      },
    });
    rematches.set(id, { game, endpoint, offer, pickers: new Map() });
    return rematchControls(id);
  }

  // Invalidate every picker synchronously. Discord edits can wait for acknowledgement.
  function closeRematch(id) {
    const rematch = rematches.get(id);
    rematches.delete(id);
    for (const picker of rematch.pickers.values()) privateViews.delete(picker.id);
    return rematch;
  }

  function clearRematch({ endpoint, pickers }, reason) {
    // Only remove the button. The previous result and its mentions must stay untouched.
    return Promise.all([
      updateMessage(request, endpoint, { method: 'PATCH', body: { components: [] } }, 'clearRematch', logger),
      ...Array.from(pickers.values(), picker => edit(picker.endpoint, reason, 'updateConfirmation')),
    ]);
  }

  function requestRematch(id, player, { id: pickerId, token }) {
    const rematch = rematches.get(id);
    if (!rematch) return notice('This rematch is no longer available. Start a new round.');
    const { opponent, error } = rematch.offer.opponentFor(player);
    if (error) return notice(error);
    if (!hasText(pickerId) || privateViews.has(pickerId) || invitations.has(pickerId) || rematches.has(pickerId)) {
      return notice('This move selection is already open.');
    }

    logger.debug('rematchRequested');
    // Reopening a dismissed prompt replaces only this player's previous selection.
    const previous = rematch.pickers.get(player);
    const endpoint = `webhooks/${appId}/${token}/messages/@original`;
    rematch.pickers.set(player, { id: pickerId, endpoint });
    const reply = showPrivate(pickerId, token, { game: rematch.game, player, opponent, mode: 'initial', rematchId: id });
    if (previous) {
      privateViews.delete(previous.id);
      reply.afterResponse = () => edit(previous.endpoint, 'Use your latest move selection.', 'updateConfirmation');
    }
    return reply;
  }

  function expiredContent(view) {
    if (view.result) logger.debug('replayExpired');
    return view.result ?? messages.selectionExpired;
  }

  function showPrivate(id, token, view) {
    // Each update uses the latest interaction's ID and webhook. Old clicks cannot
    // consume the new controls, even after returning to the same result with Back.
    const { game, opponent, mode, result } = view;
    privateViews.set(id, view);
    // Rematch pickers share the result's original deadline, including late requests.
    if (!view.rematchId) {
      const endpoint = `webhooks/${appId}/${token}/messages/@original`;
      view.expiresAt = now() + replayLifetimeMs;
      view.cancelTimer = schedule(() => {
        if (privateViews.get(id) !== view) return;
        privateViews.delete(id);
        return edit(endpoint, expiredContent(view), 'updateConfirmation');
      }, replayLifetimeMs);
    }

    const prompt = messages.movePrompt(game, opponent);
    if (mode === 'initial') return privateMessage(prompt, moveControls(id, game.moves, mode));

    const content = mode === 'result' ? result : prompt;
    const components = mode === 'result'
      ? playAgainControls(id)
      : moveControls(id, game.moves, mode);
    return { response: { type: Response.UPDATE_MESSAGE, data: { content, components } } };
  }

  function privateAction(control, player, interaction) {
    const { id, action } = control;
    const view = privateViews.get(id);
    if (!view) return notice('This move selection is no longer active. Start a new round.');
    if (player !== view.player) return notice('Only the challenger can use these controls.');
    const { game, opponent, mode, result } = view;
    const { id: nextId, token } = interaction;
    const expired = !view.rematchId && now() >= view.expiresAt;
    const move = selectedMove(game.moves, control);
    const exit = mode === 'initial' ? 'cancel' : 'back';
    const valid = mode === 'result' ? action === 'again' : action === exit || move !== undefined;
    if (!expired && !valid) return notice('Invalid move.');
    if (!opponent && (!hasText(nextId) || privateViews.has(nextId))) {
      return notice('Invalid interaction. Please try again.');
    }

    // Consume the old controls before starting a round or showing the next screen.
    privateViews.delete(id);
    view.cancelTimer?.();
    const rematch = rematches.get(view.rematchId);
    if (view.rematchId && !rematch) return notice('This rematch is no longer available.');
    rematch?.pickers.delete(player);
    if (expired) {
      return { response: { type: Response.UPDATE_MESSAGE, data: closed(expiredContent(view)) } };
    }
    if (action === 'cancel') {
      return { response: { type: Response.UPDATE_MESSAGE, data: closed(messages.cancelled) } };
    }
    if (action === 'again') {
      logger.debug('playAgainRequested');
      return showPrivate(nextId, token, { player, game, result, mode: 'replay' });
    }
    if (action === 'back') {
      return showPrivate(nextId, token, { player, game, result, mode: 'result' });
    }
    if (rematch) {
      const claim = rematch.offer.claim(player);
      if (claim.error) return { response: { type: Response.UPDATE_MESSAGE, data: closed(claim.error) } };
      const previous = closeRematch(view.rematchId);
      logger.debug('rematchInitiated');
      return startChallenge(id, game, player, move, claim.opponent, token, previous);
    }
    if (opponent) return startChallenge(id, game, player, move, opponent, token);

    const round = matches.start(id, game, player, move);
    return showPrivate(nextId, token, { player, game, mode: 'result', result: messages.botResult(game, move, round) });
  }

  function startChallenge(id, game, player, move, opponent, token, previousResult) {
    // Use the fresh component interaction for edits throughout the full multiplayer deadline.
    const webhook = `webhooks/${appId}/${token}`;
    const invitation = { game, rematch: Boolean(previousResult), privateEndpoint: `${webhook}/messages/@original` };
    const round = matches.start(id, game, player, move, opponent, () => {
      invitations.delete(id);
      const { privateText, publicText } = messages.expired(player, opponent);
      return Promise.all([
        edit(invitation.privateEndpoint, privateText, 'expireChallenge'),
        updatePublic(invitation, publicText, 'expireChallenge'),
      ]);
    });
    if (round.error) return notice(round.error);
    invitations.set(id, invitation);

    // Discord takes whole seconds. Never advertise time beyond the enforced deadline.
    const deadline = Math.floor(round.deadlineUnixMs / 1000);
    const confirmation = {
      content: messages.confirmation(opponent, move, deadline),
      components: withdrawControls(id),
    };
    // The private original is editable via @original. Only the public follow-up mentions the opponent.
    const body = {
      content: messages.invitation(game, player, opponent, deadline, invitation.rematch),
      components: moveControls(id, game.moves),
      allowed_mentions: { users: [opponent] },
    };
    return {
      response: { type: Response.UPDATE_MESSAGE, data: confirmation },
      async afterResponse() {
        invitation.publicEndpoint = publish(id, player, webhook, invitation, body);
        const cleanup = previousResult && clearRematch(previousResult, 'A rematch has already been initiated.');
        await Promise.all([invitation.publicEndpoint, cleanup]);
      },
    };
  }

  function respond(interaction, player) {
    const control = parseComponent(interaction.data);
    if (control.error) return notice(control.error);
    const { action, id } = control;
    if (['pick', 'choose', 'cancel', 'again', 'back'].includes(action)) {
      return privateAction(control, player, interaction);
    }
    if (action === 'rematch') return requestRematch(id, player, interaction);
    const invitation = invitations.get(id);
    if (!invitation) return notice('This challenge has expired or is no longer active. Start a new round.');

    // Update the clicked message directly. Only the other message needs a REST edit.
    function complete({ publicText, privateText }, components = []) {
      invitations.delete(id);
      const withdraw = action === 'withdraw';
      return {
        response: { type: Response.UPDATE_MESSAGE, data: { ...closed(withdraw ? privateText : publicText), components } },
        afterResponse: () => withdraw
          ? updatePublic(invitation, publicText, 'updateInvitation')
          : edit(invitation.privateEndpoint, privateText, 'updateConfirmation'),
      };
    }

    if (action === 'withdraw') {
      const round = matches.cancel(id, player);
      if (round.error) return notice(round.error);
      return complete(messages.withdrawn(player, round.opponent));
    }
    if (action === 'decline') {
      const round = matches.decline(id, player);
      if (round.error) return notice(round.error);
      return complete(messages.declined(round.player, player));
    }

    const move = selectedMove(invitation.game.moves, control);
    if (!move) return notice('Invalid move.');
    const round = matches.finish(id, player, move);
    if (round.error) return notice(round.error);
    const publicText = messages.multiplayerResult([round.player, player], [round.firstMove, move], round.outcome);
    const controls = offerRematch(id, invitation.game, round.player, player, interaction.token);
    return complete({ publicText, privateText: messages.completed }, controls);
  }

  return function handle(interaction) {
    const { type, data, id, member, user, token } = interaction ?? {};
    if (type === InteractionType.PING) return { response: { type: Response.PONG } };
    if (type !== InteractionType.APPLICATION_COMMAND && type !== InteractionType.MESSAGE_COMPONENT) {
      return notice('Unsupported interaction.');
    }

    // Guild interactions nest the user under member. Direct messages supply user directly.
    const player = (member?.user ?? user)?.id;
    if (!hasText(player) || !data || typeof data !== 'object' || Array.isArray(data)) {
      return notice('Invalid interaction. Please try again.');
    }
    if (type === InteractionType.APPLICATION_COMMAND) {
      if (!hasText(id) || !hasText(data.name)) return notice('Invalid command. Please try again.');
      return openPicker(id, data, player, token);
    }

    return respond(interaction, player);
  };
}
