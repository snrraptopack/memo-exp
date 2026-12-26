import { gameInfo, type GameKind } from '../../shared/games';
import { parseList, type GameRow, type PublicUser } from '../store/rows';
import { ENGINES } from './engines';

type UserLookup = (id: string) => PublicUser;

function parseState(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

/** A game as one viewer sees it: who plays, whose turn, who won. Used by the chat card. */
export function gameSummary(row: GameRow, viewerId: string, userOf: UserLookup) {
  const info = gameInfo(row.kind);
  const players = parseList(row.players);
  const seatIndex = players.indexOf(viewerId);
  const seat: 0 | 1 | null = seatIndex === 0 ? 0 : seatIndex === 1 ? 1 : null;
  let turnUserId: string | null = null;
  let score = '';
  if (row.status === 'active' || row.status === 'finished') {
    const engine = ENGINES[row.kind as GameKind];
    const state = parseState(row.state);
    const turn = row.status === 'active' ? engine.turn(state) : null;
    turnUserId = turn === null ? null : players[turn] ?? null;
    score = engine.score(state);
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    kind: info.kind,
    title: info.title,
    emoji: info.emoji,
    competitive: info.competitive,
    status: row.status,
    createdBy: row.created_by,
    players: players.map((id) => {
      const user = userOf(id);
      return { id: user.id, name: user.name, color: user.color, avatar: user.avatar };
    }),
    seat,
    turnUserId,
    winnerId: row.winner,
    score,
    updatedAt: row.updated_at,
  };
}

export type GameSummary = ReturnType<typeof gameSummary>;

/**
 * The summary plus the board or round, with anything secret hidden from this viewer, and the
 * rematch asked for after it (who asked, and whether it was accepted).
 */
export function gameDetail(row: GameRow, viewerId: string, userOf: UserLookup, rematch: GameRow | null = null) {
  const summary = gameSummary(row, viewerId, userOf);
  const engine = ENGINES[row.kind as GameKind];
  const board = row.status === 'active' || row.status === 'finished'
    ? engine.view(parseState(row.state), summary.seat)
    : null;
  return {
    ...summary,
    board,
    rematch: rematch === null ? null : { id: rematch.id, status: rematch.status, askedBy: rematch.created_by },
  };
}
