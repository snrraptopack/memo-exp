/** Errors the compiler reports, with the place in the authored module. */

export class CompileError extends Error {
  /** The message without its prefix and place, to report the same error elsewhere. */
  readonly reason: string;

  constructor(
    message: string,
    readonly path: string,
    readonly line?: number,
    readonly column?: number,
  ) {
    const place = line === undefined ? path : `${path}:${line}:${column}`;
    super(`memo-dom: ${message} (${place})`);
    this.name = 'CompileError';
    this.reason = message;
  }

  /** An error at a UTF-16 offset in `source`, as yuku reports positions. */
  static at(message: string, path: string, source: string, offset: number): CompileError {
    const { line, column } = locate(source, offset);
    return new CompileError(message, path, line, column);
  }
}

/**
 * Something that compiles but will likely go wrong at run time. The program is still built; a tool
 * prints it with its place, as it would an error (`CompiledModules.warnings`).
 */
export interface CompileWarning {
  /** What is wrong, without a prefix or the place. */
  readonly message: string;
  /** The module, by its key in the modules given. */
  readonly path: string;
  /** One-based line and column in the authored text. */
  readonly line: number;
  readonly column: number;
}

/** A warning as every tool prints it, written as a `CompileError`'s message is. */
export function formatWarning(warning: CompileWarning): string {
  return `memo-dom: warning: ${warning.message} (${warning.path}:${warning.line}:${warning.column})`;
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
