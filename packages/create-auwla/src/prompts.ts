/**
 * The questions `auwla-create` asks in a terminal: a menu chosen with the arrow keys and
 * Enter, and a line of text. Node's own `readline`, so the starter installs nothing to ask.
 * What a key does and what a menu shows are plain functions (`move`, `drawMenu`), tested without
 * a terminal; `select` connects them to one.
 */
import { stdin, stdout } from 'node:process';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { stripVTControlCharacters } from 'node:util';

export interface Option<T> {
  readonly value: T;
  readonly label: string;
  /** A few words on what choosing it gives, shown dimmed beside the label. */
  readonly hint?: string;
}

/** A key as `readline` reports it. */
export interface Key {
  readonly name?: string;
  readonly ctrl?: boolean;
}

/** What a key does to a menu: the option it moves to, `choose`, `cancel`, or nothing. */
export function move(index: number, count: number, key: Key): number | 'choose' | 'cancel' | undefined {
  if (key.ctrl && key.name === 'c') return 'cancel';
  if (key.name === 'escape') return 'cancel';
  if (key.name === 'return' || key.name === 'enter') return 'choose';
  if (key.name === 'up' || key.name === 'k') return (index - 1 + count) % count;
  if (key.name === 'down' || key.name === 'j' || key.name === 'tab') return (index + 1) % count;
  return undefined;
}

const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;
const cyan = (text: string) => `\x1b[36m${text}\x1b[39m`;

interface MenuSize {
  readonly rows: number;
  readonly columns: number;
}

function fitLine(line: string, columns: number): string {
  const plain = stripVTControlCharacters(line);
  if (plain.length < columns) {
    return line;
  }
  return `${Array.from(plain).slice(0, Math.max(0, columns - 2)).join('')}…`;
}

/** Fit the choices in the viewport and keep the current choice visible. */
export function drawMenu<T>(
  question: string,
  options: readonly Option<T>[],
  index: number,
  size: MenuSize = { rows: Infinity, columns: Infinity },
): string[] {
  const visible = Math.max(1, size.rows - 1);
  const lastStart = Math.max(0, options.length - visible);
  const start = Math.min(lastStart, Math.max(0, index - Math.floor(visible / 2)));
  const position = lastStart > 0 ? ` (${index + 1}/${options.length})` : '';
  const lines = size.rows > 1 ? [`${cyan('?')} ${question}${position} ${dim('(↑/↓, Enter)')}`] : [];

  for (const [offset, option] of options.slice(start, start + visible).entries()) {
    const hint = option.hint === undefined ? '' : ` ${dim(`— ${option.hint}`)}`;
    if (start + offset === index) {
      lines.push(`${cyan('❯')} ${cyan(option.label)}${hint}`);
    } else {
      lines.push(`  ${option.label}${hint}`);
    }
  }
  return lines.map(line => fitLine(line, size.columns));
}

/** The line a question leaves behind once answered. */
export function drawAnswer(question: string, answer: string): string {
  return `${cyan('✔')} ${question} ${cyan(answer)}`;
}

/** Ends the run as Ctrl+C would: the terminal back as it was, exit code 130, no stack. */
function cancel(): never {
  stdout.write(`\x1b[?25h\n${dim('Cancelled; nothing was written.')}\n`);
  process.exit(130);
}

/** A menu: the arrow keys (or j/k) move, Enter chooses, Ctrl+C or Escape cancels. */
export async function select<T>(question: string, options: readonly Option<T>[], initial = 0): Promise<T> {
  let index = initial;
  let drawn = 0;
  const terminalRows = () => stdout.rows || 24;
  const clearMenu = () => {
    const up = Math.min(drawn, terminalRows()) - 1;
    const firstRow = up > 0 ? `\x1b[${up}A` : '';
    return `\r${firstRow}\x1b[0J`;
  };
  const draw = () => {
    const lines = drawMenu(question, options, index, { rows: terminalRows(), columns: stdout.columns || 80 });
    const clear = drawn > 0 ? clearMenu() : '';
    // Stay on the last line so a full-height menu never scrolls past the top.
    stdout.write(`${clear}${lines.join('\r\n')}`);
    drawn = lines.length;
  };

  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write('\x1b[?25l');
  draw();
  stdout.on('resize', draw);

  const chosen = await new Promise<T>(resolve => {
    const onKey = (_text: string, key: Key = {}) => {
      const next = move(index, options.length, key);
      if (next === undefined || next === index) return;
      if (next === 'cancel') {
        stdout.write(clearMenu());
        cancel();
      }
      if (next === 'choose') {
        stdin.off('keypress', onKey);
        resolve(options[index]!.value);
        return;
      }
      index = next;
      draw();
    };
    stdin.on('keypress', onKey);
  });

  stdout.off('resize', draw);
  stdin.setRawMode(false);
  stdin.pause();
  // The menu collapses to its answer.
  stdout.write(`${clearMenu()}${drawAnswer(question, options[index]!.label)}\n\x1b[?25h`);
  return chosen;
}

/** A line of text, with its default shown and taken when the answer is empty. */
export async function text(question: string, fallback: string): Promise<string> {
  const prompt = createInterface({ input: stdin, output: stdout });
  prompt.on('SIGINT', cancel);
  const answer = (await prompt.question(`${cyan('?')} ${question} ${dim(`(${fallback})`)} `)).trim() || fallback;
  prompt.close();
  return answer;
}
