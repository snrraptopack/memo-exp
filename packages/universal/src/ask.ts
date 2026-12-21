/**
 * A yes or no question in the terminal, for a step the person should agree to first.
 */
import { createInterface } from 'node:readline/promises';

/** Whether someone is there to answer: a build machine's terminal has nobody at it. */
export function canAsk(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

/** Ask `question`, and give whether the answer was yes. Enter alone answers `otherwise`. */
export async function ask(question: string, otherwise: boolean): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await terminal.question(`${question} (${otherwise ? 'Y/n' : 'y/N'}) `)).trim();
    return answer === '' ? otherwise : /^y(es)?$/i.test(answer);
  } finally {
    terminal.close();
  }
}
