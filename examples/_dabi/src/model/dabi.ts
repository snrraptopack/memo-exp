/** What the app knows: the deck, today, and the stickers of what is done. Kept on this device. */
import { FIRST_IDEAS, KIND_OF_TONE, type Idea, type Tone } from './ideas';

const STORAGE_KEY = 'dabi';

/** More than this in a day is a list again, and not a day. */
export const MOST_IN_A_DAY = 5;

export interface Card extends Idea {
  /** Another each time the card comes round, so that it is dealt anew. */
  turn: number;
}

export interface Sticker {
  id: string;
  idea: Idea;
  /** Where its middle is on the board, from 0 to 1. */
  x: number;
  y: number;
  tilt: number;
}

/** Where a card comes from: the side it was thrown to, or above for a new one. */
export type Way = 'yes' | 'later' | 'top';

interface Saved {
  welcomed: boolean;
  deck: Card[];
  today: Idea[];
  stickers: Sticker[];
}

/** Where new stickers land, one after the other, so that they do not cover each other. */
const LANDINGS = [[0.28, 0.2], [0.7, 0.3], [0.36, 0.48], [0.74, 0.6], [0.26, 0.76], [0.55, 0.14], [0.6, 0.82]] as const;

function firstDay(): Saved {
  return {
    welcomed: false,
    deck: FIRST_IDEAS.map((idea) => ({ ...idea, turn: 0 })),
    today: [],
    stickers: [],
  };
}

function read(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Saved | null;
    return saved ?? firstDay();
  } catch {
    return firstDay();
  }
}

class Dabi {
  welcomed: boolean;
  deck: Card[];
  today: Idea[];
  stickers: Sticker[];

  /** What the last swipe in the deck did, to take it back. */
  last: { id: string; side: 'yes' | 'later' } | undefined;

  /** The card that was just put on top, and where it comes from. */
  private returning: { turn: number; from: Way } | undefined;

  constructor(saved: Saved) {
    this.welcomed = saved.welcomed;
    this.deck = saved.deck;
    this.today = saved.today;
    this.stickers = saved.stickers;
  }

  get isFull(): boolean {
    return this.today.length >= MOST_IN_A_DAY;
  }

  welcome(): void {
    this.welcomed = true;
    this.save();
  }

  /** The top card is for today. */
  take(): void {
    const card = this.deck.shift();
    if (card === undefined) {
      return;
    }
    this.today.push(card);
    this.last = { id: card.id, side: 'yes' };
    this.save();
  }

  /** The top card goes under the others. */
  later(): void {
    const card = this.deck.shift();
    if (card === undefined) {
      return;
    }
    this.deck.push({ ...card, turn: card.turn + 1 });
    this.last = { id: card.id, side: 'later' };
    this.save();
  }

  undo(): void {
    const { last } = this;
    if (last === undefined) {
      return;
    }
    const from: Idea[] = last.side === 'yes' ? this.today : this.deck;
    const index = from.findIndex(({ id }) => id === last.id);
    this.last = undefined;
    if (index !== -1) {
      const [idea] = from.splice(index, 1);
      this.putOnTop(idea!, last.side);
    }
  }

  /** Where `card` comes from, if it was just put on top. Says so once, for the first time it is shown. */
  wayBack({ turn }: Card): Way | undefined {
    const { returning } = this;
    if (returning?.turn !== turn) {
      return undefined;
    }
    this.returning = undefined;
    return returning.from;
  }

  /** Not today after all. */
  putBack(id: string): void {
    const index = this.today.findIndex((idea) => idea.id === id);
    if (index !== -1) {
      const [idea] = this.today.splice(index, 1);
      this.putOnTop(idea!);
    }
  }

  finish(id: string): void {
    const index = this.today.findIndex((idea) => idea.id === id);
    if (index === -1) {
      return;
    }
    const [idea] = this.today.splice(index, 1);
    const [x, y] = LANDINGS[this.stickers.length % LANDINGS.length]!;
    this.stickers.push({ id: `${id}-${Date.now()}`, idea: idea!, x, y, tilt: (this.stickers.length % 3) * 9 - 9 });
    this.last = undefined;
    this.save();
  }

  move(from: number, to: number): void {
    const [idea] = this.today.splice(from, 1);
    this.today.splice(to, 0, idea!);
    this.save();
  }

  write(title: string, minutes: number, tone: Tone): void {
    const id = `own-${Date.now()}`;
    this.putOnTop({ id, title, note: 'Your own idea.', minutes, tone, kind: KIND_OF_TONE[tone] }, 'top');
  }

  place(sticker: Sticker, x: number, y: number): void {
    sticker.x = x;
    sticker.y = y;
    this.save();
  }

  peel(id: string): void {
    const index = this.stickers.findIndex((sticker) => sticker.id === id);
    if (index !== -1) {
      this.stickers.splice(index, 1);
      this.save();
    }
  }

  private putOnTop(idea: Idea, from: Way = 'top'): void {
    const turn = Date.now();
    this.returning = { turn, from };
    this.deck.unshift({ ...idea, turn });
    this.last = undefined;
    this.save();
  }

  private save(): void {
    const { welcomed, deck, today, stickers } = this;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ welcomed, deck, today, stickers }));
  }
}

export const dabi = new Dabi(read());
