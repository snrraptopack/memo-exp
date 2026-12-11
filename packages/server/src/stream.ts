import type { StringRenderableNode } from './string-document';
import { stringTier } from './view';
import { createPayloadScriptTag } from './render';
import type { RenderOptions } from './index';
import type { ServerComponent } from './root-id';
import { isPageContent, type PageContent } from '@auwla/runtime';
import type { ServerHeadTag } from '@auwla/runtime/server';
import { RenderSession, type RenderSettlement } from './session';
import {
  RegionTracker,
  SourceDeltas,
  streamBootstrap,
  streamChunk,
  streamedState,
  type StreamNode,
} from './stream-regions';

export interface PreparedRenderStream {
  readonly stream: ReadableStream<Uint8Array>;
  /**
   * Settles once route preparation (authentication gates, redirects, routed
   * data) has decided the response. Rejects with the redirect or failure.
   * Resolves with the route components the page shows that a browser loads
   * with their route (`RenderSession.routeComponents`), before any HTML is sent.
   */
  readonly prepared: Promise<readonly string[]>;
  /**
   * Settles with `prepared`: the status a `$routed` asked for by returning an error response
   * (`RenderSession.status`), or `undefined`.
   */
  readonly status: Promise<number | undefined>;
  /**
   * The tags the page's `<head>` blocks show (`RenderSession.pageHead`), once the first render has
   * run, which is at once after `prepared`: the page's head is written before any HTML is sent.
   */
  readonly head: Promise<readonly ServerHeadTag[]>;
  /** Settles after the complete server render succeeds or rejects. */
  readonly ready: Promise<RenderSettlement>;
}

/**
 * Send the shell, then every region whose data settles, until the request
 * data is idle or the settle budget elapses. Undelivered sources stay
 * `streamed` pending; the browser fetches them once the document ends.
 */
async function streamRegions(
  session: RenderSession,
  root: StringRenderableNode,
  push: (part: string) => Promise<void>,
): Promise<void> {
  const serialize = (node: StreamNode) => session.serialize(node, true, false);
  // A numbered page (compiler output) streams its numbered elements; the old compiler's, its marker ranges.
  const numbered = session.creations?.cloned === true;
  const tracker = new RegionTracker(root, serialize, numbered ? (node) => session.creationIds.get(node) : undefined);
  const payload = session.payload();
  const state = payload.state === undefined ? undefined : streamedState(payload.state);
  const deltas = new SourceDeltas(state ?? { formatVersion: 1, sources: [] });
  const pages = new Map<string, PageContent>();
  for (const record of state?.sources ?? []) if (record.snapshot.status === 'success' &&
    record.contractId === 'aw-fetch/v1:page:1' && isPageContent(record.snapshot.data)) pages.set(record.sourceId, record.snapshot.data);
  const nonce = session.options.nonce;
  await push(
    session.wrap(serialize(root)) +
    createPayloadScriptTag(session.rootId, { ...payload, streaming: true, ...(state === undefined ? {} : { state }) }) +
    streamBootstrap(nonce),
  );
  const started = performance.now();
  const budgetEnd = started + session.settleTimeout;
  let step: 'idle' | 'progress' | 'timeout';
  do {
    step = await session.nextSettlement(budgetEnd);
    const sources = deltas.take(streamedState(session.dataRuntime.serializeState()));
    const pageChanges: { before: string; after: string }[] = [];
    for (const record of sources) if (record.snapshot.status === 'success' && record.contractId === 'aw-fetch/v1:page:1' && isPageContent(record.snapshot.data)) {
      const page = record.snapshot.data, previous = pages.get(record.sourceId);
      if (page.progress && page.progress.id === previous?.progress?.id) pageChanges.push({ before: previous.html, after: page.html });
      pages.set(record.sourceId, page);
    }
    const regions = tracker.changes(pageChanges);
    if (regions.length > 0 || sources.length > 0) {
      await push(streamChunk(session.rootId, regions, sources, nonce));
    }
  } while (step === 'progress');
  session.settlement = Object.freeze({
    status: step === 'idle' ? 'complete' : 'timeout',
    settleMs: performance.now() - started,
  });
}

/**
 * Render a compiled application as a Web stream and expose its completion.
 *
 * In `stream` mode the shell is sent as soon as route preparation and mount
 * finish, followed by each pending region as `<template>` chunks in completion
 * order. In `resolve` mode the host can flush its document prefix while this
 * stream settles request data, then pipe a fully resolved application body
 * followed by its state envelope. In `shell` mode the pending UI is emitted
 * immediately and the browser fetches pending data itself.
 *
 * Cancelling the stream aborts the render session: in-flight route
 * preparation and data settlement stop and request runtimes are released.
 */
export function prepareRenderToReadableStream(
  component: ServerComponent,
  options: RenderOptions = {},
): PreparedRenderStream {
  const encoder = new TextEncoder();
  const prepared = Promise.withResolvers<readonly string[]>();
  const head = Promise.withResolvers<readonly ServerHeadTag[]>();
  const queue: string[] = [];
  let cancelled = false;
  const drained = new Set<() => void>();
  let wake: (() => void) | undefined;
  const push = (part: string): void => {
    if (cancelled) return;
    queue.push(part);
    wake?.();
  };
  let session: RenderSession | undefined;
  let status: number | undefined;
  const pushRegion = async (part: string): Promise<void> => {
    const signal = session!.signal;
    signal.throwIfAborted();
    push(part);
    if (queue.length > 0) {
      let finish!: () => void;
      try {
        await new Promise<void>(resolve => {
          finish = resolve;
          drained.add(finish);
          signal.addEventListener('abort', finish, { once: true });
        });
      } finally {
        drained.delete(finish);
        signal.removeEventListener('abort', finish);
      }
    }
    signal.throwIfAborted();
  };
  const work = RenderSession.execute(
    component,
    options,
    stringTier(),
    async current => {
      session = current;
      await current.prepare();
      status = current.status;
      prepared.resolve(current.routeComponents());
      const root = current.mount() as unknown as StringRenderableNode;
      head.resolve(current.pageHead());
      if (current.streamsRegions) return streamRegions(current, root, pushRegion);
      await current.settle();
      push(current.wrap(current.serialize(root)));
      if (current.carriesPayload && (options.markers === true || current.initialBindings)) {
        push(createPayloadScriptTag(current.rootId, current.payload()));
      }
    },
  );
  let finished = false;
  let failure: { readonly error: unknown } | undefined;
  void work.then(
    () => { finished = true; wake?.(); },
    (error: unknown) => { failure = { error }; finished = true; wake?.(); },
  );
  const ready = work.then(() => session!.settlement);
  // A failure before preparation completes rejects `prepared`; afterwards it
  // only rejects `ready` and the stream.
  work.catch(prepared.reject);
  work.catch(head.reject);
  // Consumers observe failures through the stream, `prepared`, or `ready`;
  // never leave the internal promises unhandled when none is awaited.
  ready.catch(() => {});
  prepared.promise.catch(() => {});
  head.promise.catch(() => {});
  const preparedStatus = prepared.promise.then(() => status);
  preparedStatus.catch(() => {});

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (queue.length === 0 && !finished) {
        await new Promise<void>(resolve => { wake = resolve; });
        wake = undefined;
      }
      if (cancelled) return;
      if (queue.length > 0) {
        for (const part of queue.splice(0)) controller.enqueue(encoder.encode(part));
        for (const finish of drained) finish();
        return;
      }
      if (failure !== undefined) controller.error(failure.error);
      else controller.close();
    },
    cancel(reason) {
      cancelled = true;
      queue.length = 0;
      session?.abort(reason);
      return work.catch(() => {});
    },
  });
  return { stream, prepared: prepared.promise, status: preparedStatus, head: head.promise, ready };
}

export function renderToReadableStream(
  component: ServerComponent,
  options: RenderOptions = {},
): ReadableStream<Uint8Array> {
  return prepareRenderToReadableStream(component, options).stream;
}
