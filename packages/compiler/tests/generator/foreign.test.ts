/**
 * Random programs with a foreign library must behave like the reference: what the library keeps
 * and changes later, through a call, a timer or a getter read directly or by a helper, shows
 * (`features/handlers/foreign-values.ts`, `runtime/src/mutation.ts`, `checkTouchable`).
 *
 *   FC_RUNS=200 bun test generator/foreign      more programs (default 25)
 *   FC_SEED=123 bun test generator/foreign      repeat a run
 */
import { it } from 'bun:test';
import fc from 'fast-check';
import { observeBoth } from '../harness/run';
import { printProgram } from './print';
import { foreignProgram } from './program';

const RUNS = Number(process.env.FC_RUNS ?? 25);
const SEED = process.env.FC_SEED === undefined ? undefined : Number(process.env.FC_SEED);
const TIME_LIMIT_MS = Number(process.env.FC_TIME_LIMIT_MS ?? 120_000);

it('generated programs with a foreign library behave like the reference', async () => {
  let run = 0;
  const property = fc.asyncProperty(foreignProgram, async (generated) => {
    const testCase = printProgram(generated);
    const { reference, compiled } = await observeBoth(`foreign-${run++}`, testCase);
    for (let i = 0; i < reference.length; i++) {
      if (reference[i] !== compiled[i]) throw new Error(`step ${i}\nreference ${reference[i]}\ncompiled  ${compiled[i]}`);
    }
  });
  const result = await fc.check(property, { numRuns: RUNS, seed: SEED, interruptAfterTimeLimit: TIME_LIMIT_MS });
  if (!result.failed || result.counterexample === null) return;
  const testCase = printProgram(result.counterexample[0]);
  const steps = (testCase.steps ?? []).map((step) => JSON.stringify(step)).join(', ');
  const reason = result.errorInstance instanceof Error ? result.errorInstance.message : String(result.errorInstance);
  throw new Error(`seed ${result.seed}\n\n${testCase.source}\n\nsteps: ${steps}\n\n${reason}`);
}, TIME_LIMIT_MS + 60_000);
