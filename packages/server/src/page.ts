/**
 * Render compiler-selected page definitions in isolated server sessions.
 *
 * `pageWrapper`: where a page needs an element of its own (a progressive page's owner, a bound
 * page's numbered range), it is a `<slot>`. Outside a shadow root a slot does nothing, and every
 * browser's own stylesheet gives it `display: contents`, so it adds no box to the layout, and it
 * may sit where a `<div>` may not (inside a `<p>`). Until 2026-11-27 it was
 * `<div style="display:contents">`, an inline style a Content Security Policy without
 * `'unsafe-inline'` for styles refuses (`packages/vite/tests/csp-built.test.ts`).
 */
import { registerRootFactory } from '@auwla/runtime/server';
import { render } from './render';
import type { RenderOptions } from './index';
import type { ServerComponent } from './root-id';
import { encodePageHtml, encodePageFrame, encodePageFailure, type PageContent } from '@auwla/runtime';
import { isServerPage, pageUpdates, type ServerPageDefinition, type ServerPageUpdates } from './page-definition';
import { encodePageInputs } from './page-inputs';
import { RenderSession } from './session';
import type { StringRenderableNode } from './string-document';
import { stringTier } from './view';
import { RegionTracker, type StreamNode } from './stream-regions';
import { reportStreamError } from './live';
export { createComponentPage, createServerPage, isServerPage } from './page-definition';
export type { ServerPageDefinition } from './page-definition';

export type ServerPageRender = PageContent;

/** Reuse the renderer's source settlement and region ownership, not a second async UI model. */
export function serverPageUpdates(page: ServerPageDefinition,
  options: Omit<RenderOptions, 'initialKey' | 'markers' | 'mode'> = {},
): ServerPageUpdates {
  const cancellation = new AbortController();
  options = { ...options, signal: options.signal ? AbortSignal.any([options.signal, cancellation.signal]) : cancellation.signal };
  return pageUpdates(async function*() {
    // Existing fixed binding proofs have no unresolved render-time regions.
    // Keep their exact initial-HTML contract and interactive lifetime intact.
    if (page.binding) { yield await renderServerPage(page, options); return; }
    const component: ServerComponent = (id, parent) => page.create(id, parent);
    registerRootFactory(component, { id: page.id, create: () => component(page.id, null) });
    const session = new RenderSession(component, { ...options, mode: 'stream', markers: true }, stringTier());
    const generation = crypto.randomUUID();
    let sequence = 0;
    const changes = new Map<string, { id: string; html: string; sequence: number }>();
    try {
      await session.run(() => session.prepare());
      const root = session.run(() => session.mount()) as unknown as StringRenderableNode;
      const serialize = (node: StreamNode) => session.serialize(node, true, false);
      // As the document stream does (`stream.ts`): a numbered page (compiler output) sends its
      // numbered elements as regions; the old compiler's, its marker ranges.
      const numbered = session.creations?.cloned === true;
      const tracker = new RegionTracker(root, serialize, numbered ? (node) => session.creationIds.get(node) : undefined);
      const snapshot = (complete: boolean): PageContent => session.run(() => {
        sequence++;
        for (const region of tracker.changes()) changes.set(region.id, { ...region, sequence });
        let html = serialize(root);
        // One stable owner scopes marker lookup, even for authored fragments (`pageWrapper`).
        const open = `<slot data-aw-page-render="${generation}" data-aw-page-sequence="${sequence}">`;
        if (page.wrapped) {
          if (!html.startsWith('<div>') || !html.endsWith('</div>')) throw new Error('auwla: invalid progressive page root');
          html = open + html.slice(5, -6) + '</slot>';
        } else html = open + html + '</slot>';
        return { $aw: 'page', version: 1, id: page.id, html,
          ...(page.styles?.length ? { styles: page.styles } : {}),
          progress: { id: generation, sequence, complete, regions: [...changes.values()].sort((a,b) => a.sequence - b.sequence) },
        };
      });
      const immediate = await session.run(() => session.dataRuntime.settle(0));
      yield snapshot(immediate);
      if (immediate) return;
      const budgetEnd = performance.now() + session.settleTimeout;
      for (;;) {
        const step = await session.run(() => session.nextSettlement(budgetEnd));
        if (step === 'timeout') throw new DOMException('Server page did not settle before its timeout', 'TimeoutError');
        yield snapshot(step === 'idle');
        if (step === 'idle') return;
      }
    } finally { session.dispose(); }
  }, () => cancellation.abort());
}

/** Negotiate inert, incrementally decoded HTML without changing ordinary endpoint reads. */
export async function serverPageStreamResponse(updates: ServerPageUpdates, request: Request,
  onError?: (error: unknown) => void | Promise<void>,
): Promise<Response> {
  const iterator = updates[Symbol.asyncIterator]();
  // First-mount failures still belong to ordinary HTTP/onError handling.
  let first: IteratorResult<PageContent> | undefined = await iterator.next();
  const encoder = new TextEncoder();
  let stopped = false;
  const stop = async () => { if (!stopped) { stopped = true; updates.cancel(); await iterator.return?.().catch(() => {}); } };
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (stopped) { controller.close(); return; }
      try {
        const current = first ?? await iterator.next(); first = undefined;
        if (current.done) { controller.close(); await stop(); return; }
        controller.enqueue(encoder.encode(encodePageFrame(current.value)));
      } catch (error) {
        const failed = !stopped && !request.signal.aborted;
        try { if (failed) controller.enqueue(encoder.encode(encodePageFailure())); if (!stopped) controller.close(); }
        finally { await stop(); if (failed) void reportStreamError(error, request, onError); }
      }
    },
    cancel: stop,
  }, { highWaterMark: 1 }), { headers: {
    'content-type': 'text/html; charset=utf-8', 'x-aw-page': '2',
    'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff',
  } });
}

/** Finite UI results are HTML fragments, never document navigation instructions. */
export function serverPageResponse(page: PageContent): Response {
  return new Response(encodePageHtml(page), { headers: {
    'content-type': 'text/html; charset=utf-8',
    'x-aw-page': '1',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  } });
}

/**
 * Evaluate a selected page without rerunning its action. Vite supplies the
 * matching binding identity and projected client inputs; opaque definitions
 * never pass through ordinary data serialization before this boundary.
 */
export async function renderServerPage(
  page: ServerPageDefinition,
  options: Omit<RenderOptions, 'initialKey' | 'markers' | 'mode'> = {},
): Promise<ServerPageRender> {
  if (!isServerPage(page)) throw new TypeError('Expected a compiled server page');
  const component: ServerComponent = (id, parent) => page.create(id, parent);
  registerRootFactory(component, { id: page.id, create: () => component(page.id, null),
    ...(page.delivery ? {initialDelivery:page.delivery} : {}),
  });
  const adopt = page.contained === true && page.binding !== undefined;
  const result = await render(component, {
    ...options,
    mode: 'resolve',
    markers: adopt,
    ...(!adopt && page.delivery ? { initialKey: page.delivery.key } : {}),
  });
  if (result.settlement.status === 'timeout') {
    throw new DOMException('Server page did not settle before its timeout', 'TimeoutError');
  }
  let html = result.html;
  if (page.wrapped) {
    if (!html.startsWith('<div>') || !html.endsWith('</div>')) throw new Error('auwla: invalid compiled page root');
    html = page.binding ? '<slot>' + html.slice(5, -6) + '</slot>' : html.slice(5, -6);
  } else if (page.contained && page.binding) {
    // Keep the page's numbered range inside its own element (`pageWrapper`). The containing
    // application's adoption treats that element as a single creation.
    html = '<slot>' + html + '</slot>';
  }
  return { $aw: 'page', version: 1, id: page.id, html,
    ...(page.styles?.length ? {styles:page.styles} : {}),
    ...(page.binding ? { binding: { key: page.binding.key, ...encodePageInputs(page.binding.inputs()) } } : {}),
  };
}
