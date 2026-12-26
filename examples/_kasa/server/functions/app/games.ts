import { error } from '@auwla/server';
import { define } from '../../define';
import { announceChat } from '../../helpers/announce';
import { ENGINES } from '../../games/engines';
import { gameDetail } from '../../games/view';
import type { Kasa } from '../../store/kasa';
import { parseList, type GameRow } from '../../store/rows';
import { GAME_KINDS, gameInfo, type GameKind } from '../../../shared/games';

// Games played inside a chat. An invite is a message with a card; the first other member to
// accept plays. Moves are checked by the rules in server/games/engines.ts.

/** A game the signed-in person can see: they're in its chat. */
async function visibleGame(kasa: Kasa, gameId: string, userId: string) {
  const game = await kasa.game(gameId);
  if (game === null || await kasa.membership(game.chat_id, userId) === null) {
    return null;
  }
  return game;
}

/**
 * Tells the game screen and the chat card that the game changed. A rematch also updates the
 * game it came from, whose screen shows the rematch's state.
 */
async function announceGame(kasa: Kasa, game: GameRow) {
  define.invalidate(['game', game.id]);
  const previous = await kasa.rematchOf(game.id);
  if (previous !== null) define.invalidate(['game', previous.id]);
  await announceChat(kasa, game.chat_id);
}

/** The game's board or round, live for both players and anyone watching. */
export const getGame = define.function({
  async get({ state, services }, gameId: string) {
    const me = state.session!.userId;
    const game = await visibleGame(services.kasa, gameId, me);
    if (game === null) {
      return error({ message: 'This game isn’t in any of your chats.' }, { status: 404 });
    }
    const userOf = await services.kasa.usersByIds(parseList(game.players));
    const rematch = game.rematch_id === null ? null : await services.kasa.game(game.rematch_id);
    return gameDetail(game, me, userOf, rematch);
  },

  live: (_context, gameId) => ['game', gameId],
});

/** Posts an invite card in the chat. */
export const inviteToGame = define.function({
  async post({ state, services }, chatId: string, kind: GameKind) {
    const me = state.session!.userId;
    if (!GAME_KINDS.includes(kind)) {
      return error({ message: 'Unknown game.' }, { status: 422 });
    }
    const members = await services.kasa.memberIds(chatId);
    if (!members.includes(me)) {
      return error({ message: 'You’re not in this chat.' }, { status: 403 });
    }
    if (members.length < 2) {
      return error({ message: 'Games need someone to play with. Invite them from a chat with another person.' }, { status: 422 });
    }
    const gameId = await services.kasa.createGame({ chatId, kind, createdBy: me, players: [me], status: 'invited', state: {} });
    await services.kasa.addMessage({ chatId, senderId: me, kind: 'game', text: gameInfo(kind).title, meta: { game: gameId } });
    await announceChat(services.kasa, chatId);
    return { gameId };
  },
});

/** Accepts or declines an invite. Accepting starts the game. */
export const answerGameInvite = define.function({
  async post({ state, services }, gameId: string, accept: boolean) {
    const me = state.session!.userId;
    const game = await visibleGame(services.kasa, gameId, me);
    if (game === null) {
      return error({ message: 'This game isn’t in any of your chats.' }, { status: 404 });
    }
    if (game.status !== 'invited') {
      return error({ message: 'Someone already answered this invite.' }, { status: 409 });
    }
    if (game.created_by === me) {
      // The inviter can only take their invite back.
      if (accept) return error({ message: 'Wait for someone to accept.' }, { status: 422 });
      await services.kasa.saveGame(game, { status: 'cancelled' });
      await announceGame(services.kasa, game);
      return { status: 'cancelled' };
    }
    // A rematch invite already names both players (in their new seats); only the other one answers.
    const named = parseList(game.players);
    if (named.length === 2 && !named.includes(me)) {
      return error({ message: 'This rematch is between the two players.' }, { status: 403 });
    }
    const saved = accept
      ? await services.kasa.saveGame(game, {
        status: 'active',
        players: named.length === 2 ? named : [game.created_by, me],
        state: ENGINES[game.kind as GameKind].start(),
      })
      : await services.kasa.saveGame(game, { status: 'declined' });
    if (!saved) {
      return error({ message: 'Someone else answered first.' }, { status: 409 });
    }
    await announceGame(services.kasa, game);
    return { status: accept ? 'active' : 'declined' };
  },
});

/** Plays a move. The rules decide whether it's allowed and whether the game is over. */
export const playGame = define.function({
  async post({ state, services }, gameId: string, move: Record<string, unknown>) {
    const me = state.session!.userId;
    const game = await visibleGame(services.kasa, gameId, me);
    if (game === null) {
      return error({ message: 'This game isn’t in any of your chats.' }, { status: 404 });
    }
    if (game.status !== 'active') {
      return error({ message: 'This game isn’t running.' }, { status: 409 });
    }
    const players = parseList(game.players);
    const seat = players.indexOf(me);
    if (seat !== 0 && seat !== 1) {
      return error({ message: 'You’re watching this game.' }, { status: 403 });
    }
    if (typeof move !== 'object' || move === null) {
      return error({ message: 'That move isn’t allowed.' }, { status: 422 });
    }

    const engine = ENGINES[game.kind as GameKind];
    const next = engine.move(JSON.parse(game.state), seat, move);
    if (typeof next === 'string') {
      return error({ message: next }, { status: 422 });
    }
    const outcome = engine.outcome(next);
    const saved = await services.kasa.saveGame(game, {
      state: next,
      status: outcome.done ? 'finished' : 'active',
      winner: outcome.winner === null ? null : players[outcome.winner],
    });
    if (!saved) {
      return error({ message: 'The game moved on — try again.' }, { status: 409 });
    }
    await announceGame(services.kasa, game);
    return { done: outcome.done };
  },
});

/** Leaves a running game. In a game with a winner, the other player wins. */
export const endGame = define.function({
  async post({ state, services }, gameId: string) {
    const me = state.session!.userId;
    const game = await visibleGame(services.kasa, gameId, me);
    if (game === null || game.status !== 'active') {
      return error({ message: 'This game isn’t running.' }, { status: 409 });
    }
    const players = parseList(game.players);
    if (!players.includes(me)) {
      return error({ message: 'You’re watching this game.' }, { status: 403 });
    }
    const winner = gameInfo(game.kind).competitive ? players.find((id) => id !== me) ?? null : null;
    await services.kasa.saveGame(game, { status: 'finished', winner });
    await announceGame(services.kasa, game);
    return { ok: true };
  },
});

/**
 * Asks for a rematch: the same game, the same two players, the other one going first. The first
 * player to ask sends an invite; when the other asks too (or taps Accept), it starts. Two people
 * asking at the same moment still get one game.
 */
export const rematch = define.function({
  async post({ state, services }, gameId: string) {
    const me = state.session!.userId;
    const kasa = services.kasa;

    for (let attempt = 0; attempt < 3; attempt++) {
      const game = await visibleGame(kasa, gameId, me);
      const players = game === null ? [] : parseList(game.players);
      if (game === null || game.status !== 'finished' || !players.includes(me) || players.length !== 2) {
        return error({ message: 'Only the players of a finished game can ask for a rematch.' }, { status: 422 });
      }

      // Someone already asked: join theirs, or keep waiting on your own.
      const existing = game.rematch_id === null ? null : await kasa.game(game.rematch_id);
      if (existing !== null && existing.status !== 'declined' && existing.status !== 'cancelled') {
        if (existing.status === 'invited' && existing.created_by !== me) {
          const started = await kasa.saveGame(existing, { status: 'active', state: ENGINES[existing.kind as GameKind].start() });
          if (!started) continue;
          await announceGame(kasa, existing);
        }
        return { gameId: existing.id };
      }

      // Nobody has yet (or the last ask was turned down): send an invite.
      const newGameId = await kasa.createGame({
        chatId: game.chat_id,
        kind: game.kind,
        createdBy: me,
        players: [players[1], players[0]],
        status: 'invited',
        state: {},
      });
      if (!await kasa.linkRematch(game.id, newGameId, game.rematch_id)) {
        // The other player asked in the same moment. Use theirs.
        await kasa.deleteGame(newGameId);
        continue;
      }
      await kasa.addMessage({
        chatId: game.chat_id,
        senderId: me,
        kind: 'game',
        text: `${gameInfo(game.kind).title} rematch`,
        meta: { game: newGameId },
      });
      define.invalidate(['game', game.id]);
      await announceChat(kasa, game.chat_id);
      return { gameId: newGameId };
    }
    return error({ message: 'The rematch changed while you asked. Try again.' }, { status: 409 });
  },
});
