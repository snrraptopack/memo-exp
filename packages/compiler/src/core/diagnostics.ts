/**
 * Errors and warnings the compiler reports, with the place in the authored module.
 *
 * Every message takes one shape (`Explanation`), so a person reading it learns what is wrong in
 * their own code, where, why it isn't allowed and how to fix it, without knowing the compiler:
 *
 *   auwla: `$effect` is used as a value, not called (src/App.tsx:4:15)
 *
 *      4 |   const run = $effect;
 *        |               ^
 *
 *   Why: the compiler replaces each `$effect(...)` call, so there is no `$effect` to hold.
 *   Fix: call it where the effect is declared.
 *     Not like this: const run = $effect;
 *     Like this:     $effect(() => { … });
 *
 *   [AW-E001] docs-next/reference/errors.md#aw-e001
 */

/** Where the errors reference lives; each code is a heading there. */
export const ERRORS_REFERENCE = 'docs-next/reference/errors.md';

/** What a message says, in plain words, each part naming the author's code rather than the compiler's. */
export interface Explanation {
  /** What is wrong, naming the author's own code. No final period: the place follows it. */
  readonly what: string;
  /** Why it isn't allowed, in one sentence. */
  readonly why: string;
  /** How to fix it. */
  readonly fix: string;
  /** Code like the author's, and the same code written so it works, when the fix is code. */
  readonly example?: { readonly before: string; readonly after: string };
  /** A short tag such as `AW-E001`: a heading in the errors reference, so the message can be searched. */
  readonly code: string;
}

/**
 * A syntax mistake the parser found, in its words (`message`, and `help` when it has one).
 * `language` names what the file is read as: `TypeScript`, `JavaScript` or `.auwla`.
 */
export function syntaxMistake(language: string, message: string, help?: string | null): Explanation {
  // `Expected …` as `expected …`, to follow the colon; a code or name at the start stays as it is.
  const words = /^[A-Z][a-z]/.test(message) ? message[0]!.toLowerCase() + message.slice(1) : message;
  return {
    what: `This file isn't valid ${language}: ${words.replace(/\.$/, '')}`,
    why: 'The compiler reads the whole file before compiling any of it, so it stops at the first syntax mistake.',
    fix: help === null || help === undefined
      ? 'Correct the syntax at the marked spot; an unclosed bracket or tag above it is a common cause.'
      : `${help.replace(/\.$/, '')} at the marked spot.`,
    code: 'AW-T001',
  };
}

/**
 * A mistake of the compiler's, not the author's: `what` says what it got wrong. The author can only
 * report it, so the message asks for that and offers a way round.
 */
export function compilerBug(what: string): Explanation {
  return {
    what: `The compiler got this code wrong: ${what}`,
    why: 'Your code is fine; this is a bug in Auwla.',
    fix: 'Please report it with this message and the code around the marked line. Until it is fixed, '
      + 'writing the marked code another way (a helper function, a separate variable) usually avoids it.',
    code: 'AW-B001',
  };
}

export class CompileError extends Error {
  /**
   * The message without its prefix, place and quoted line: what, why, fix and example. Editors,
   * which show the place and code themselves, show this.
   */
  readonly reason: string;
  /** The tag naming the entry in the errors reference. */
  readonly code: string;
  /** The authored line quoted with the spot marked, when the text is known. */
  readonly frame?: string;

  /**
   * `source`: the text `line` and `column` count in, to quote the line. `length`: how many
   * characters from the column to mark, one if left out. It is kept, so the error can be moved
   * to another text (`authoredError`) with the whole range still marked.
   */
  constructor(
    readonly explanation: Explanation,
    readonly path: string,
    readonly line?: number,
    readonly column?: number,
    source?: string,
    readonly length = 1,
  ) {
    const frame = source === undefined || line === undefined || column === undefined
      ? undefined
      : codeFrame(source, line, column, length);
    super(formatMessage(explanation, path, line, column, frame));
    this.name = 'CompileError';
    this.reason = formatReason(explanation);
    this.code = explanation.code;
    if (frame !== undefined) this.frame = frame;
  }

  /** An error at a UTF-16 offset in `source`, as yuku reports positions. */
  static at(explanation: Explanation, path: string, source: string, offset: number, length = 1): CompileError {
    const { line, column } = locate(source, offset);
    return new CompileError(explanation, path, line, column, source, length);
  }
}

/**
 * Something that compiles but will likely go wrong at run time. The program is still built; a tool
 * prints it with its place, as it would an error (`CompiledModules.warnings`).
 */
export interface CompileWarning {
  readonly explanation: Explanation;
  /** What, why, fix and example, without the place: as `CompileError.reason`. */
  readonly message: string;
  /** The module, by its key in the modules given. */
  readonly path: string;
  /** One-based line and column in the authored text. */
  readonly line: number;
  readonly column: number;
  /** The authored line quoted with the spot marked. */
  readonly frame?: string;
}

/** A warning at a UTF-16 offset of the authored text. */
export function warningAt(explanation: Explanation, path: string, authored: string, offset: number): CompileWarning {
  const { line, column } = locate(authored, offset);
  return {
    explanation,
    message: formatReason(explanation),
    path,
    line,
    column,
    frame: codeFrame(authored, line, column, 1),
  };
}

/** A warning as every tool prints it, laid out as a `CompileError`'s message is. */
export function formatWarning(warning: CompileWarning): string {
  return formatMessage(warning.explanation, warning.path, warning.line, warning.column, warning.frame, 'warning: ');
}

/** One-based line and column of a UTF-16 offset. */
export function locate(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < offset && index < source.length; index++) {
    if (source[index] === '\n') {
      line++;
      lineStart = index + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

/** The reference entry a code names, as printed at the end of a message. */
export function referenceOf(code: string): string {
  return `${ERRORS_REFERENCE}#${code.toLowerCase()}`;
}

/** What, why, fix and example: a message without its place. */
export function formatReason(explanation: Explanation): string {
  const lines = [`${sentence(explanation.what)}`, `Why: ${explanation.why}`, `Fix: ${explanation.fix}`];
  if (explanation.example !== undefined) lines.push(...exampleLines(explanation.example));
  return lines.join('\n');
}

function formatMessage(
  explanation: Explanation,
  path: string,
  line: number | undefined,
  column: number | undefined,
  frame: string | undefined,
  kind = '',
): string {
  const place = line === undefined ? path : `${path}:${line}:${column}`;
  const parts = [`auwla: ${kind}${explanation.what} (${place})`];
  if (frame !== undefined) parts.push(frame);
  const advice = [`Why: ${explanation.why}`, `Fix: ${explanation.fix}`];
  if (explanation.example !== undefined) advice.push(...exampleLines(explanation.example));
  parts.push(advice.join('\n'));
  parts.push(`[${explanation.code}] ${referenceOf(explanation.code)}`);
  return parts.join('\n\n');
}

/**
 * `Not like this:` and `Like this:`, each on its own line, a code of several lines indented under
 * its label: the same pair the errors reference's examples use (`docs-next/reference/errors.md`).
 */
function exampleLines(example: { readonly before: string; readonly after: string }): string[] {
  return [labelled('Not like this', example.before), labelled('Like this', example.after)];
}

function labelled(label: string, code: string): string {
  const lines = code.split('\n');
  if (lines.length === 1) return `  ${`${label}:`.padEnd(14)} ${code}`;
  return [`  ${label}:`, ...lines.map((line) => `    ${line}`)].join('\n');
}

/** A sentence ends with a period, unless it already ends with one, or with `!` or `?`. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** The longest stretch of a line quoted; a longer one is cut around the column. */
const FRAME_WIDTH = 100;

/**
 * The line at `line` quoted, with the gutter showing its number and `^` under the `length`
 * characters from `column`:
 *
 *     12 |   const total = derived(() => count++);
 *        |                               ^^^^^
 */
export function codeFrame(source: string, line: number, column: number, length: number): string | undefined {
  const written = source.split(/\r\n|\r|\n/)[line - 1];
  if (written === undefined) return undefined;
  // One line is quoted, so its indentation shows nothing; leaving it out keeps more of the code.
  const indent = Math.min(written.length - written.trimStart().length, Math.max(0, column - 1));
  const text = written.slice(indent);
  const at = column - 1 - indent;

  let start = 0;
  let end = text.length;
  if (end > FRAME_WIDTH) {
    start = Math.max(0, Math.min(at - FRAME_WIDTH / 2, end - FRAME_WIDTH));
    end = Math.min(end, start + FRAME_WIDTH);
  }
  const shown = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  const offset = at - start + (start > 0 ? 1 : 0);
  // Tabs stay tabs under the line, so the marker lines up however wide a terminal shows them.
  const lead = shown.slice(0, offset).replace(/[^\t]/g, ' ');
  const marks = '^'.repeat(Math.max(1, Math.min(length, shown.length - offset)));

  const number = String(line);
  const gutter = ' '.repeat(number.length);
  return `  ${number} | ${shown}\n  ${gutter} | ${lead}${marks}`;
}
