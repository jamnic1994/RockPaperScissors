import {
  InteractionType, InteractionResponseType as Response, InteractionResponseFlags,
  MessageComponentTypes as Component, ButtonStyleTypes,
} from 'discord-interactions';
import { label, userCommand } from './commands.js';
import { failureFields, updateMessage } from './api.js';
import { createRematch, replayLifetimeMs } from '../replays.js';
import { createLogger } from '../logger.js';

const icons = new Map([['rock', '🪨'], ['paper', '📄'], ['scissors', '✂️']]);
const row = components => ({ type: Component.ACTION_ROW, components });
const button = (custom_id, name, label) => ({
  type: Component.BUTTON, style: ButtonStyleTypes.SECONDARY, custom_id,
  ...(name && { emoji: { name } }), ...(label && { label }),
});

function moveControls(id, moves, mode = 'invitation') {
  const privatePicker = mode !== 'invitation';
  const action = privatePicker ? 'pick' : 'play';
  let exit = button(`decline:${id}`, '❌');
  if (mode === 'initial') exit = button(`cancel:${id}`, null, 'Cancel');
  if (mode === 'replay') exit = button(`back:${id}`, '↩️', 'Back');
  // Reserve the fifth button for leaving the current screen.
  if (moves.length > 4) {
    return [row([{
      type: Component.STRING_SELECT, custom_id: `${privatePicker ? 'choose' : 'select'}:${id}`,
      options: moves.map((move, index) => ({ label: label(move), value: String(index) })),
    }]), row([exit])];
  }
  const choices = moves.map((move, index) => {
    const icon = icons.get(move);
    return button(`${action}:${id}:${index}`, icon, icon ? undefined : label(move));
  });
  return [row([...choices, exit])];
}

function message(content, components = [], ephemeral = false) {
  const data = { content };
  if (ephemeral) data.flags = InteractionResponseFlags.EPHEMERAL;
  if (components.length) data.components = components;
  return { response: { type: Response.CHANNEL_MESSAGE_WITH_SOURCE, data } };
}

const closed = content => ({ content, components: [], allowed_mentions: { parse: [] } });
export const notice = text => message(text, [], true);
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

function displayMove(move) {
  const icon = icons.get(move);
  return icon ? `${icon} **${label(move)}**` : `**${label(move)}**`;
}

function winningPlay(moves, { winner, verb }) {
  return `${label(moves[winner])} ${verb} ${moves[1 - winner]}.`;
}

const drawSummary = "🤝 **It's a draw!**";

function botResult(game, move, { botMove, outcome }) {
  let summary = drawSummary;
  if (outcome.winner !== null) {
    const winner = outcome.winner === 0 ? '🏆 **You win!**' : '🤖 **The bot wins!**';
    summary = `${winner} ${winningPlay([move, botMove], outcome)}`;
  }
  return [
    `🎮 **${game.name}**`, '',
    `You chose ${displayMove(move)}.`,
    `The bot chose ${displayMove(botMove)}.`, '', summary,
  ].join('\n');
}

function multiplayerResult(players, moves, outcome) {
  const choices = players.map((player, i) => `${player} chose ${displayMove(moves[i])}.`);
  const summary = outcome.winner === null
    ? drawSummary
    : `🏆 **${players[outcome.winner]} wins!** ${winningPlay(moves, outcome)}`;
  return [...choices, '', summary].join('\n');
}

function selectedMove(moves, select, index, values) {
  if (select !== (moves.length > 4)) return;
  if (select && (!Array.isArray(values) || values.length !== 1 || !hasText(values[0]))) return;
  const choice = select ? values[0] : index;
  if (/^\d+$/.test(choice) && Object.hasOwn(moves, choice)) return moves[choice];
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
      const result = matches.cancel(id, player);
      if (result.error) return;
      invitations.delete(id);
      await edit(invitation.privateEndpoint, 'Could not send the challenge. Please try again.', 'updateConfirmation');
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
        return clearRematch(closeRematch(id), 'Rematch expired.');
      },
    });
    rematches.set(id, { game, endpoint, offer, pickers: new Map() });
    return row([button(`rematch:${id}`, '🔄', 'Rematch')]);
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
    return view.result ?? 'Move selection expired.';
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

    const target = opponent ? `<@${opponent}>` : 'the bot';
    const prompt = `🎮 **${game.name}** vs ${target}\nChoose your move.`;
    if (mode === 'initial') return message(prompt, moveControls(id, game.moves, mode), true);

    const content = mode === 'result' ? result : prompt;
    const components = mode === 'result'
      ? [row([button(`again:${id}`, '🔄', 'Play Again')])]
      : moveControls(id, game.moves, mode);
    return { response: { type: Response.UPDATE_MESSAGE, data: { content, components } } };
  }

  function privateAction(id, player, interaction, action, index) {
    const view = privateViews.get(id);
    if (!view) return notice('This move selection is no longer active. Start a new round.');
    if (player !== view.player) return notice('Only the challenger can use these controls.');
    const { game, opponent, mode, result } = view;
    const { id: nextId, token, data } = interaction;
    const expired = !view.rematchId && now() >= view.expiresAt;
    const move = selectedMove(game.moves, action === 'choose', index, data.values);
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
      return { response: { type: Response.UPDATE_MESSAGE, data: closed('Challenge cancelled.') } };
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
    return showPrivate(nextId, token, { player, game, mode: 'result', result: botResult(game, move, round) });
  }

  function startChallenge(id, game, player, move, opponent, token, previousResult) {
    // Use the fresh component interaction for edits throughout the full multiplayer deadline.
    const webhook = `webhooks/${appId}/${token}`;
    const invitation = { game, privateEndpoint: `${webhook}/messages/@original` };
    const round = matches.start(id, game, player, move, opponent, () => {
      invitations.delete(id);
      const content = `Challenge expired. <@${opponent}> did not respond to <@${player}> in time.`;
      return Promise.all([
        edit(invitation.privateEndpoint, 'Challenge expired.', 'expireChallenge'),
        updatePublic(invitation, content, 'expireChallenge'),
      ]);
    });
    if (round.error) return notice(round.error);
    invitations.set(id, invitation);

    const deadline = Math.ceil(Date.now() / 1000) + round.timeoutSeconds;
    const expires = `⏳ Expires <t:${deadline}:R>`;
    const confirmation = {
      content: `**Challenge sent to <@${opponent}>**\nYour move: ${displayMove(move)}\n${expires}`,
      components: [row([button(`withdraw:${id}`, '↩️', 'Withdraw Challenge')])],
    };
    // The private original is editable via @original. Only the public follow-up mentions the opponent.
    const body = {
      content: `🎮 **${game.name}**\n<@${player}> has challenged <@${opponent}>${previousResult ? ' to a rematch' : ''}!\nChoose a move to play or ❌ to decline.\n${expires}`,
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
    const { data } = interaction;
    const parts = /^(pick|choose|cancel|again|back|rematch|play|select|decline|withdraw):([a-zA-Z0-9_-]+)(?::(\d+))?$/.exec(data.custom_id);
    if (!parts) return notice('Unknown action.');
    const [, action, id, index] = parts;
    const select = action === 'select' || action === 'choose';
    const expected = select ? Component.STRING_SELECT : Component.BUTTON;
    const needsIndex = action === 'play' || action === 'pick';
    if (data.component_type !== expected || needsIndex !== (index !== undefined)) {
      return notice('Invalid challenge.');
    }
    if (['pick', 'choose', 'cancel', 'again', 'back'].includes(action)) {
      return privateAction(id, player, interaction, action, index);
    }
    if (action === 'rematch') return requestRematch(id, player, interaction);
    const invitation = invitations.get(id);
    if (!invitation) return notice('This challenge has expired or is no longer active. Start a new round.');

    // Update the clicked message directly. Only the other message needs a REST edit.
    function complete(publicText, privateText, components = []) {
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
      return complete(`<@${player}> withdrew their challenge to <@${round.opponent}>.`, 'Challenge withdrawn.');
    }
    if (action === 'decline') {
      const round = matches.decline(id, player);
      if (round.error) return notice(round.error);
      return complete(`<@${player}> declined the challenge from <@${round.player}>.`, 'Challenge declined.');
    }

    const move = selectedMove(invitation.game.moves, select, index, data.values);
    if (!move) return notice('Invalid move.');
    const round = matches.finish(id, player, move);
    if (round.error) return notice(round.error);
    const text = multiplayerResult([`<@${round.player}>`, `<@${player}>`], [round.firstMove, move], round.outcome);
    const rematch = offerRematch(id, invitation.game, round.player, player, interaction.token);
    return complete(text, 'Challenge completed.', [rematch]);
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

    if (!hasText(data.custom_id)) return notice('Unknown action.');
    return respond(interaction, player);
  };
}
