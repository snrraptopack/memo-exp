// The games anyone can start in a chat. Rules live on the server (server/games/); this list is
// what both sides show.

export const GAMES = [
  { kind: 'tictactoe', title: 'Tic-Tac-Toe', emoji: '❌', blurb: 'Three in a row wins. Quick and classic.', competitive: true },
  { kind: 'connect4', title: 'Connect Four', emoji: '🔴', blurb: 'Drop discs, line up four.', competitive: true },
  { kind: 'rps', title: 'Rock Paper Scissors', emoji: '✊', blurb: 'Pick in secret. First to 3 wins.', competitive: true },
  { kind: 'truth', title: 'Truth or Dare', emoji: '🎯', blurb: 'Take turns: answer honestly or take the dare.', competitive: false },
  { kind: 'wyr', title: 'Would You Rather', emoji: '🤔', blurb: 'Both choose in secret — see how often you match.', competitive: false },
  { kind: 'quiz', title: 'How Well Do You Know Me?', emoji: '💞', blurb: 'Answer about yourself, guess about them.', competitive: false },
] as const;

export type GameKind = (typeof GAMES)[number]['kind'];

export const GAME_KINDS = GAMES.map((game) => game.kind) as GameKind[];

export function gameInfo(kind: string) {
  return GAMES.find((game) => game.kind === kind) ?? GAMES[0];
}

export type GameStatus = 'invited' | 'active' | 'finished' | 'declined' | 'cancelled';
