import { Worker } from 'node:worker_threads';
import type { ReactivityHint } from '@memoized-dom/jsx-plus/editor/hints';
import type { HintReply, HintRequest } from './hint-worker';

interface PendingAnalysis {
  resolve(hints: readonly ReactivityHint[]): void;
  reject(error: Error): void;
}

/** The adapter submits one document at a time and keeps unsent edits on its own queue. */
export class HintAnalysis {
  private worker: Worker | undefined;
  private pending: PendingAnalysis | undefined;

  constructor(private readonly entry: string) {}

  async run(request: HintRequest): Promise<readonly ReactivityHint[]> {
    const worker = this.worker ??= this.startWorker();
    const result = Promise.withResolvers<readonly ReactivityHint[]>();
    this.pending = result;
    worker.postMessage(request);
    return result.promise;
  }

  dispose(): void {
    const worker = this.worker;
    this.worker = undefined;
    this.pending?.resolve([]);
    this.pending = undefined;
    void worker?.terminate().catch(() => {});
  }

  private startWorker(): Worker {
    const worker = new Worker(this.entry);
    worker.on('message', (reply: HintReply) => {
      if (this.worker !== worker) return;

      const pending = this.pending;
      this.pending = undefined;
      if ('error' in reply) pending?.reject(new Error(reply.error));
      else pending?.resolve(reply.hints);
    });

    const stopped = (error: Error) => {
      if (this.worker !== worker) return;

      this.worker = undefined;
      this.pending?.reject(error);
      this.pending = undefined;
    };
    worker.on('error', stopped);
    worker.on('exit', (code) => stopped(new Error(`Reactivity hint worker exited with code ${code}`)));
    worker.unref();
    return worker;
  }
}
