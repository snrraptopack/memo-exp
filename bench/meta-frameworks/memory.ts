/**
 * How much memory a server holds while it is measured: what the system counts as resident for its
 * process and any it started. From `/proc`, so only on Linux; elsewhere there is nothing to report.
 */
import { readFileSync } from 'node:fs';

/** In megabytes. */
export interface MemoryResult {
  /** Started, and asked once. */
  readonly idle: number;
  /** The middle of what was seen while requests came. */
  readonly loaded: number;
  readonly peak: number;
  /** What was being timed when it peaked. */
  readonly peakDuring: string;
  /** Some seconds after the last request, with what the runtime has given back. */
  readonly after: number;
}

const EVERY = 100;
const SETTLE = 5000;

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    // The process ended between being listed and being read.
    return '';
  }
}

/** The process and everything below it. */
function family(pid: number): number[] {
  const children = read(`/proc/${pid}/task/${pid}/children`).trim();
  return [pid, ...(children === '' ? [] : children.split(' ').flatMap((child) => family(Number(child))))];
}

function residentMegabytes(pid: number): number {
  const kilobytes = family(pid).reduce((sum, member) => sum + Number(/^VmRSS:\s+(\d+)/m.exec(read(`/proc/${member}/status`))?.[1] ?? 0), 0);
  return kilobytes / 1024;
}

const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Watches a server from now until `finish`. `during` says what is being timed. */
export function watchMemory(pid: number) {
  const supported = process.platform === 'linux';
  const idle = supported ? residentMegabytes(pid) : 0;
  const seen: number[] = [];
  let scenario = '';
  let peak = idle;
  let peakDuring = 'start';
  const timer = supported ? setInterval(() => {
    if (scenario === '') return;
    const now = residentMegabytes(pid);
    seen.push(now);
    if (now > peak) {
      peak = now;
      peakDuring = scenario;
    }
  }, EVERY) : undefined;

  return {
    during(name: string) {
      scenario = name;
    },
    async finish(): Promise<MemoryResult | undefined> {
      scenario = '';
      if (!supported) return undefined;
      await Bun.sleep(SETTLE);
      clearInterval(timer);
      return { idle, loaded: middle(seen), peak, peakDuring, after: residentMegabytes(pid) };
    },
    stop() {
      clearInterval(timer);
    },
  };
}
