import type { GameKind } from '../../shared/games';
import { DARES, QUIZ, TRUTHS, WOULD_YOU_RATHER } from './prompts';

// The rules of each game. A state is plain JSON kept in D1; players are always two user ids, and
// index 0 is the person who sent the invite. Every move is checked here, so a browser can't cheat,
// and `view` hides what the other player mustn't see yet (secret picks, quiz answers).

type Seat = 0 | 1;

export type Outcome = { done: boolean; winner: Seat | null };

export type Engine<State> = {
  start(): State;
  /** Applies a move by `seat`, or returns why it isn't allowed. */
  move(state: State, seat: Seat, move: Record<string, unknown>): State | string;
  /** Whose turn it is, or `null` when both play at once or the game is over. */
  turn(state: State): Seat | null;
  outcome(state: State): Outcome;
  /** What `seat` may see (`null` for someone watching). */
  view(state: State, seat: Seat | null): unknown;
  /** One line for the chat card, e.g. "2 – 1". */
  score(state: State): string;
};

function pick<T>(list: readonly T[], count: number): T[] {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy.slice(0, count);
}

const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);

// Grid games ---------------------------------------------------------------------------------

type GridState = {
  columns: number;
  rows: number;
  need: number;
  cells: (Seat | null)[];
  turn: Seat;
  winner: Seat | null;
  draw: boolean;
  line: number[];
  last: number | null;
};

function lineThrough(state: GridState, index: number): number[] {
  const seat = state.cells[index];
  const row = Math.floor(index / state.columns);
  const column = index % state.columns;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [index];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = column + dc * sign;
      while (r >= 0 && r < state.rows && c >= 0 && c < state.columns && state.cells[r * state.columns + c] === seat) {
        cells.push(r * state.columns + c);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (cells.length >= state.need) return cells.sort((a, b) => a - b);
  }
  return [];
}

function place(state: GridState, seat: Seat, index: number): GridState | string {
  if (state.winner !== null || state.draw) return 'This game is over.';
  if (state.turn !== seat) return 'Wait for your turn.';
  if (state.cells[index] !== null) return 'That spot is taken.';
  const cells = [...state.cells];
  cells[index] = seat;
  const next: GridState = { ...state, cells, last: index, turn: other(seat) };
  const line = lineThrough(next, index);
  if (line.length > 0) return { ...next, winner: seat, line };
  if (cells.every((cell) => cell !== null)) return { ...next, draw: true };
  return next;
}

const gridParts = {
  turn: (state: GridState) => (state.winner !== null || state.draw ? null : state.turn),
  outcome: (state: GridState): Outcome => ({ done: state.winner !== null || state.draw, winner: state.winner }),
  view: (state: GridState) => state,
  score: (state: GridState) => (state.draw ? 'Draw' : ''),
};

const tictactoe: Engine<GridState> = {
  start: () => ({ columns: 3, rows: 3, need: 3, cells: Array(9).fill(null), turn: 0, winner: null, draw: false, line: [], last: null }),
  move(state, seat, move) {
    const cell = Number(move.cell);
    if (!Number.isInteger(cell) || cell < 0 || cell > 8) return 'Pick a square.';
    return place(state, seat, cell);
  },
  ...gridParts,
};

const connect4: Engine<GridState> = {
  start: () => ({ columns: 7, rows: 6, need: 4, cells: Array(42).fill(null), turn: 0, winner: null, draw: false, line: [], last: null }),
  move(state, seat, move) {
    const column = Number(move.column);
    if (!Number.isInteger(column) || column < 0 || column > 6) return 'Pick a column.';
    for (let row = state.rows - 1; row >= 0; row--) {
      const index = row * state.columns + column;
      if (state.cells[index] === null) return place(state, seat, index);
    }
    return 'That column is full.';
  },
  ...gridParts,
};

// Rock paper scissors ------------------------------------------------------------------------

type Hand = 'rock' | 'paper' | 'scissors';
const HANDS: Hand[] = ['rock', 'paper', 'scissors'];
const BEATS: Record<Hand, Hand> = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

type RpsState = {
  target: number;
  scores: [number, number];
  picks: [Hand | null, Hand | null];
  rounds: { picks: [Hand, Hand]; winner: Seat | null }[];
  winner: Seat | null;
};

const rps: Engine<RpsState> = {
  start: () => ({ target: 3, scores: [0, 0], picks: [null, null], rounds: [], winner: null }),
  move(state, seat, move) {
    if (state.winner !== null) return 'This game is over.';
    const hand = move.hand as Hand;
    if (!HANDS.includes(hand)) return 'Pick rock, paper or scissors.';
    if (state.picks[seat] !== null) return 'You already picked this round.';
    const picks: [Hand | null, Hand | null] = [...state.picks];
    picks[seat] = hand;
    if (picks[0] === null || picks[1] === null) return { ...state, picks };
    const round = { picks: [picks[0], picks[1]] as [Hand, Hand], winner: null as Seat | null };
    if (BEATS[picks[0]] === picks[1]) round.winner = 0;
    else if (BEATS[picks[1]] === picks[0]) round.winner = 1;
    const scores: [number, number] = [...state.scores];
    if (round.winner !== null) scores[round.winner]++;
    const winner = scores[0] >= state.target ? 0 : scores[1] >= state.target ? 1 : null;
    return { ...state, scores, picks: [null, null], rounds: [...state.rounds, round], winner };
  },
  turn: () => null,
  outcome: (state) => ({ done: state.winner !== null, winner: state.winner }),
  view(state, seat) {
    return {
      target: state.target,
      scores: state.scores,
      rounds: state.rounds,
      winner: state.winner,
      // Each side sees its own pick, and only whether the other has picked.
      mine: seat === null ? null : state.picks[seat],
      picked: [state.picks[0] !== null, state.picks[1] !== null],
    };
  },
  score: (state) => `${state.scores[0]} – ${state.scores[1]}`,
};

// Truth or dare ------------------------------------------------------------------------------

type TruthState = {
  rounds: number;
  turn: Seat;
  played: number;
  current: { kind: 'truth' | 'dare'; prompt: string } | null;
  history: { seat: Seat; kind: 'truth' | 'dare' | 'skip'; prompt: string; response: string }[];
  used: string[];
  ended: boolean;
};

const truth: Engine<TruthState> = {
  start: () => ({ rounds: 10, turn: 0, played: 0, current: null, history: [], used: [], ended: false }),
  move(state, seat, move) {
    if (state.ended) return 'This game is over.';
    if (move.end === true) return { ...state, ended: true, current: null };
    if (state.turn !== seat) return 'It’s the other player’s turn.';

    if (state.current === null) {
      const kind = move.choose;
      if (kind !== 'truth' && kind !== 'dare') return 'Choose truth or dare.';
      const pool = (kind === 'truth' ? TRUTHS : DARES).filter((prompt) => !state.used.includes(prompt));
      const prompt = pick(pool.length > 0 ? pool : kind === 'truth' ? TRUTHS : DARES, 1)[0];
      return { ...state, current: { kind, prompt }, used: [...state.used, prompt] };
    }

    const skipped = move.skip === true;
    const response = typeof move.response === 'string' ? move.response.trim().slice(0, 500) : '';
    if (!skipped && response === '') return 'Write your answer, or skip.';
    const played = state.played + 1;
    return {
      ...state,
      turn: other(seat),
      played,
      current: null,
      history: [...state.history, {
        seat,
        kind: skipped ? 'skip' as const : state.current.kind,
        prompt: state.current.prompt,
        response: skipped ? '' : response,
      }].slice(-30),
      ended: played >= state.rounds,
    };
  },
  turn: (state) => (state.ended ? null : state.turn),
  outcome: (state) => ({ done: state.ended, winner: null }),
  view: (state) => state,
  score: (state) => `${state.played}/${state.rounds} turns`,
};

// Would you rather ---------------------------------------------------------------------------

type WyrState = {
  questions: [string, string][];
  index: number;
  answers: [(0 | 1)[], (0 | 1)[]];
};

const wyr: Engine<WyrState> = {
  start: () => ({ questions: pick(WOULD_YOU_RATHER, 8), index: 0, answers: [[], []] }),
  move(state, seat, move) {
    if (state.index >= state.questions.length) return 'This game is over.';
    const choice = move.choice;
    if (choice !== 0 && choice !== 1) return 'Pick one.';
    if (state.answers[seat].length > state.index) return 'Wait for the other player.';
    const answers: [(0 | 1)[], (0 | 1)[]] = [[...state.answers[0]], [...state.answers[1]]];
    answers[seat].push(choice);
    const both = answers[0].length > state.index && answers[1].length > state.index;
    return { ...state, answers, index: both ? state.index + 1 : state.index };
  },
  turn: () => null,
  outcome: (state) => ({ done: state.index >= state.questions.length, winner: null }),
  view(state, seat) {
    // Answers to the question in progress stay hidden until both have chosen.
    const revealed = state.index;
    return {
      questions: state.questions,
      index: state.index,
      answers: [state.answers[0].slice(0, revealed), state.answers[1].slice(0, revealed)],
      mine: seat === null ? null : state.answers[seat][state.index] ?? null,
      waiting: [state.answers[0].length > state.index, state.answers[1].length > state.index],
      matches: state.answers[0].slice(0, revealed).filter((answer, index) => answer === state.answers[1][index]).length,
    };
  },
  score(state) {
    const matches = state.answers[0].slice(0, state.index).filter((answer, index) => answer === state.answers[1][index]).length;
    return `${matches}/${state.index} matched`;
  },
};

// How well do you know me ----------------------------------------------------------------------

type QuizState = {
  rounds: { question: string; options: string[]; about: Seat }[];
  index: number;
  truths: (number | null)[];
  guesses: (number | null)[];
  scores: [number, number];
};

const quiz: Engine<QuizState> = {
  start() {
    const questions = pick(QUIZ, 8);
    return {
      rounds: questions.map((item, index) => ({ question: item.question, options: [...item.options], about: (index % 2) as Seat })),
      index: 0,
      truths: Array(8).fill(null),
      guesses: Array(8).fill(null),
      scores: [0, 0],
    };
  },
  move(state, seat, move) {
    if (state.index >= state.rounds.length) return 'This game is over.';
    const option = Number(move.option);
    const round = state.rounds[state.index];
    if (!Number.isInteger(option) || option < 0 || option >= round.options.length) return 'Pick an answer.';
    const truths = [...state.truths];
    const guesses = [...state.guesses];
    if (seat === round.about) {
      if (truths[state.index] !== null) return 'Wait for the other player.';
      truths[state.index] = option;
    } else {
      if (guesses[state.index] !== null) return 'Wait for the other player.';
      guesses[state.index] = option;
    }
    if (truths[state.index] === null || guesses[state.index] === null) return { ...state, truths, guesses };
    const scores: [number, number] = [...state.scores];
    // The guesser scores for knowing the other.
    if (truths[state.index] === guesses[state.index]) scores[other(round.about)]++;
    return { ...state, truths, guesses, scores, index: state.index + 1 };
  },
  turn: () => null,
  outcome(state) {
    const done = state.index >= state.rounds.length;
    if (!done || state.scores[0] === state.scores[1]) return { done, winner: null };
    return { done, winner: state.scores[0] > state.scores[1] ? 0 : 1 };
  },
  view(state, seat) {
    const current = state.rounds[state.index] ?? null;
    return {
      rounds: state.rounds.map((round, index) => ({
        ...round,
        // Earlier rounds show both answers; the current one shows only your own.
        truth: index < state.index ? state.truths[index] : seat === round.about ? state.truths[index] : null,
        guess: index < state.index ? state.guesses[index] : seat !== null && seat !== round.about ? state.guesses[index] : null,
      })),
      index: state.index,
      scores: state.scores,
      waiting: current === null ? [false, false] : [
        current.about === 0 ? state.truths[state.index] !== null : state.guesses[state.index] !== null,
        current.about === 1 ? state.truths[state.index] !== null : state.guesses[state.index] !== null,
      ],
    };
  },
  score: (state) => `${state.scores[0]} – ${state.scores[1]}`,
};

export const ENGINES: Record<GameKind, Engine<any>> = { tictactoe, connect4, rps, truth, wyr, quiz };
