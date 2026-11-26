/**
 * The questions `npm create auwla` asks in a terminal: a menu chosen with the arrow keys and
 * Enter, and a line of text. Node's own `readline`, so the starter installs nothing to ask.
 * What a key does and what a menu shows are plain functions (`move`, `drawMenu`), tested without
 * a terminal; `select` connects them to one.
 */
import { stdin, stdout } from 'node:process';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';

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

/** The menu's lines: the question, then each option, the current one marked. */
export function drawMenu<T>(question: string, options: readonly Option<T>[], index: number): string[] {
  return [
    `${cyan('?')} ${question} ${dim('(↑/↓, Enter)')}`,
    ...options.map((option, at) => {
      const hint = option.hint === undefined ? '' : ` ${dim(`— ${option.hint}`)}`;
      return at === index ? `${cyan('❯')} ${cyan(option.label)}${hint}` : `  ${option.label}${hint}`;
    }),
  ];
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
  const draw = (lines: readonly string[]) => {
    // Back to the menu's first line, then each line cleared and written again.
    if (drawn > 0) stdout.write(`\x1b[${drawn}A`);
    stdout.write(lines.map(line => `\x1b[2K${line}\n`).join(''));
    drawn = lines.length;
  };

  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write('\x1b[?25l');
  draw(drawMenu(question, options, index));

  const chosen = await new Promise<T>(resolve => {
    const onKey = (_text: string, key: Key = {}) => {
      const next = move(index, options.length, key);
      if (next === undefined) return;
      if (next === 'cancel') cancel();
      if (next === 'choose') {
        stdin.off('keypress', onKey);
        resolve(options[index]!.value);
        return;
      }
      index = next;
      draw(drawMenu(question, options, index));
    };
    stdin.on('keypress', onKey);
  });

  stdin.setRawMode(false);
  stdin.pause();
  // The menu collapses to its answer.
  stdout.write(`\x1b[${drawn}A\x1b[0J${drawAnswer(question, options[index]!.label)}\n\x1b[?25h`);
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
