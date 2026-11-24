import { isAxis, markets, type Axis, type SignalFields } from '../desk/draft/model/signal-fields';
import type { SignalReview } from '../desk/draft/model/signal-review';
import type { SignalAvailability } from './availability';

/** The levels as plain text a member can paste into a trading app. */
export function levelsText(card: SignalCardData): string {
  const lines = [
    `${card.symbol} ${card.direction.toUpperCase()} (${card.entryType} entry)`,
    `Entry ${card.entry}`,
    `Stop loss ${card.stop}`,
    ...card.targets.map((target, index) => `TP${index + 1} ${target}`),
  ];
  return lines.join('\n');
}

export interface SignalCardData {
  axis: Axis;
  market: string;
  symbol: string;
  direction: string;
  entryType: string;
  entry: string;
  stop: string;
  targets: string[];
  note?: string;
  aiReview?: { platform: string; review: SignalReview };
}

export interface PublishedSignal {
  id: string;
  card: SignalCardData;
  publishedAt: string;
  availability: SignalAvailability;
}

export function signalCardFromDraft(fields: SignalFields, review?: SignalReview): SignalCardData {
  const axis = isAxis(fields.axis) ? fields.axis : 'forex';
  const directionLabels = axis === 'crypto'
    ? { buy: 'Long', sell: 'Short' }
    : { buy: 'Buy', sell: 'Sell' };

  return {
    axis,
    market: markets[axis].label,
    symbol: fields.symbol,
    direction: fields.direction === 'buy' || fields.direction === 'sell' ? directionLabels[fields.direction] : '',
    entryType: fields.entryType,
    entry: fields.entry,
    stop: fields.stop,
    targets: [...fields.targets],
    note: fields.note.trim(),
    aiReview: review?.verdict === 'Ready to post' ? { platform: fields.aiPlatform, review } : undefined,
  };
}

export function formatSignalTime(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(value)) + ' UTC';
}
