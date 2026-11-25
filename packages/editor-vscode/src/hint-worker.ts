import { parentPort } from 'node:worker_threads';
import { reactivityHints, type ReactivityHint } from '@memoized-dom/jsx-plus/editor/hints';

export interface HintRequest {
  readonly source: string;
  readonly path: string;
}

export type HintReply = { readonly hints: readonly ReactivityHint[] } | { readonly error: string };

const port = parentPort;
if (port !== null) {
  port.on('message', ({ source, path }: HintRequest) => {
    let reply: HintReply;
    try {
      const filename = `./${path.split('/').pop() ?? 'App.auwla'}`;
      reply = { hints: reactivityHints(source, filename, { path }) };
    } catch (error) {
      reply = { error: error instanceof Error ? error.message : String(error) };
    }
    port.postMessage(reply);
  });
}
