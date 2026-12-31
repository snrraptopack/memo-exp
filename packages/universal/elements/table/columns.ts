/**
 * How wide the columns of a table are, by what is in all of its rows. As a browser does it: each column has room for its
 * longest words at least and wants to have its widest cell on one line, and the table's width is shared out between the two.
 *
 * https://www.w3.org/TR/CSS22/tables.html#auto-table-layout
 */

/** What a cell asks of the columns that it stands in, in pixels. */
export interface CellSize {
  /** Its first column, from 0, and how many it goes over. */
  readonly column: number;
  readonly span: number;
  /** As wide as its longest word, and as wide as all of it on one line. */
  readonly least: number;
  readonly most: number;
  /** Whether that is a `width` in pixels of its own. */
  readonly isFixed?: boolean;
  /** Its `width` as a part of the table's: 0.4 for `40%`. */
  readonly share?: number | undefined;
}

export interface Column {
  least: number;
  most: number;
  isFixed: boolean;
  share: number | undefined;
}

const sumOf = (numbers: readonly number[]) => numbers.reduce((sum, one) => sum + one, 0);

/** What the columns want to be. `gap` is what stands between two of them. */
export function columnsOf(cells: readonly CellSize[], gap: number): Column[] {
  const count = Math.max(0, ...cells.map(({ column, span }) => column + span));
  const columns = Array.from({ length: count }, (): Column => ({ least: 0, most: 0, isFixed: false, share: undefined }));
  // One that goes over several asks for what those in one column have left to be asked for.
  for (const cell of [...cells].sort((one, other) => one.span - other.span)) {
    const own = columns.slice(cell.column, cell.column + cell.span);
    const between = gap * (own.length - 1);
    if (own.length === 1) {
      const [column] = own as [Column];
      column.isFixed ||= cell.isFixed === true;
      column.share = cell.share === undefined ? column.share : Math.max(cell.share, column.share ?? 0);
    }
    widen(own, 'least', cell.least - between);
    widen(own, 'most', Math.max(cell.most, cell.least) - between);
    own.forEach((column) => { column.most = Math.max(column.most, column.least); });
  }

  // No more than the whole.
  let left = 1;
  for (const column of columns) {
    if (column.share !== undefined) {
      column.share = Math.min(column.share, left);
      left -= column.share;
    }
  }
  return columns;
}

/** Have these columns be `wanted` wide together at least. */
function widen(columns: readonly Column[], name: 'least' | 'most', wanted: number): void {
  const missing = wanted - sumOf(columns.map((column) => column[name]));
  if (missing <= 0) {
    return;
  }
  const free = columns.filter(({ isFixed }) => !isFixed);
  shareOut(missing, free.length > 0 ? free : columns, (column) => column.most, (column, more) => { column[name] += more; });
}

/** Share `room` out among `columns` by their weights, or evenly where none has any. */
function shareOut(room: number, columns: readonly Column[], weigh: (column: Column) => number, give: (column: Column, more: number) => void): void {
  const weights = columns.map(weigh);
  const whole = sumOf(weights);
  columns.forEach((column, index) => give(column, room * (whole > 0 ? weights[index]! / whole : 1 / columns.length)));
}

/** How wide they are together in a table that is as wide as what is in it. */
export function roomWanted(columns: readonly Column[]): number {
  const shares = sumOf(columns.map(({ share = 0 }) => share));
  const others = sumOf(columns.filter(({ share }) => share === undefined).map(({ most }) => most));
  return Math.max(
    sumOf(columns.map(({ most }) => most)),
    // One of 25% makes the table four times as wide as it, and those without a part have to fit in what is left.
    ...columns.flatMap(({ share, most }) => (share === undefined || share === 0 ? [] : [most / share])),
    others > 0 && shares > 0 && shares < 1 ? others / (1 - shares) : 0,
  );
}

/** How wide they can be together at the least. */
export function roomNeeded(columns: readonly Column[]): number {
  return sumOf(columns.map(({ least }) => least));
}

/** The width of each column where they have `room` together. */
export function widthsOf(columns: readonly Column[], room: number): number[] {
  const partOf = ({ share = 0, least }: Column) => Math.max(share * room, least);
  // Four ways to have them, each no narrower than the one before.
  const ways = [
    columns.map(({ least }) => least),
    columns.map((column) => (column.share === undefined ? column.least : partOf(column))),
    columns.map((column) => (column.share !== undefined ? partOf(column) : column.isFixed ? column.most : column.least)),
    columns.map((column) => (column.share !== undefined ? partOf(column) : column.most)),
  ];
  for (const [index, wider] of ways.entries()) {
    const most = sumOf(wider);
    if (room > most) {
      continue;
    }
    const narrower = ways[index - 1];
    if (narrower === undefined) {
      return wider;
    }
    // In between two of them.
    const least = sumOf(narrower);
    const part = most === least ? 1 : (room - least) / (most - least);
    return wider.map((width, column) => narrower[column]! + (width - narrower[column]!) * part);
  }

  // There is more room than they want: it goes to those that say nothing of their width.
  const widths = ways[3]!;
  const free = [columns.filter(({ share, isFixed }) => share === undefined && !isFixed), columns.filter(({ share }) => share === undefined), columns]
    .find((some) => some.length > 0) ?? [];
  shareOut(room - sumOf(widths), free, (column) => column.most, (column, more) => { widths[columns.indexOf(column)]! += more; });
  return widths;
}

/** The letters that are narrower than most, and wider. */
const NARROW = /[iljtfrI.,:;'!|()[\]\s]/;
const WIDE = /[mwMW@%—]/;
/** Those of a script without spaces: a line may end after each. */
const BY_ITSELF = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

function weightOf(letters: string): number {
  let weight = 0;
  for (const letter of letters) {
    weight += BY_ITSELF.test(letter) ? 1.8 : NARROW.test(letter) ? 0.5 : WIDE.test(letter) ? 1.5 : letter >= 'A' && letter <= 'Z' ? 1.25 : 1;
  }
  return weight;
}

/**
 * How much of the width of `text`, all of it on one line, its longest word has: from 0 to 1. Lynx tells no width of a single
 * word, so this goes by the letters. It is rather too much than too little, for a word that has too little room is cut in two.
 */
export function longestWord(text: string): number {
  const lines = text.split('\n').map((line) => line.trim().replace(/\s+/g, ' '));
  const whole = Math.max(...lines.map(weightOf));
  if (whole === 0) {
    return 0;
  }
  const words = lines.flatMap((line) => line.split(/\s|(?<=[^\s-]-)(?=[^\s\d])/)).flatMap((word) => (BY_ITSELF.test(word) ? [...word] : [word]));
  return Math.min(1, (Math.max(...words.map(weightOf)) / whole) * (words.length === 1 ? 1 : 1.1));
}
