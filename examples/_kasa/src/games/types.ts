import type { getGame } from '#server-functions';

// What each game's board looks like for this viewer (server/games/engines.ts `view`).

export type Game = ReturnType<typeof getGame>;
export type Play = (move: Record<string, unknown>) => Promise<void>;

export type GridBoard = {
  columns: number;
  rows: number;
  need: number;
  cells: (0 | 1 | null)[];
  turn: 0 | 1;
  winner: 0 | 1 | null;
  draw: boolean;
  line: number[];
  last: number | null;
};

export type Hand = 'rock' | 'paper' | 'scissors';

export type RpsBoard = {
  target: number;
  scores: [number, number];
  rounds: { picks: [Hand, Hand]; winner: 0 | 1 | null }[];
  winner: 0 | 1 | null;
  mine: Hand | null;
  picked: [boolean, boolean];
};

export type TruthBoard = {
  rounds: number;
  turn: 0 | 1;
  played: number;
  current: { kind: 'truth' | 'dare'; prompt: string } | null;
  history: { seat: 0 | 1; kind: 'truth' | 'dare' | 'skip'; prompt: string; response: string }[];
  ended: boolean;
};

export type WyrBoard = {
  questions: [string, string][];
  index: number;
  answers: [(0 | 1)[], (0 | 1)[]];
  mine: 0 | 1 | null;
  waiting: [boolean, boolean];
  matches: number;
};

export type QuizBoard = {
  rounds: { question: string; options: string[]; about: 0 | 1; truth: number | null; guess: number | null }[];
  index: number;
  scores: [number, number];
  waiting: [boolean, boolean];
};
