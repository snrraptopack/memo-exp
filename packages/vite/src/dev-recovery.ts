import type { ViteDevServer } from 'vite';

export const serverUpdateEvent = 'auwla:server-update';

/** The server's own live steps, passed on to the browser for the devtools (`forwardServerDiagnostics`). */
export const serverDiagnosticEvent = 'auwla:server-diagnostic';

/** What `@auwla/server` reports of its live work (`server/src/live.ts`): no payloads. */
const SERVER_LIVE_EVENTS = new Set(['subscribe', 'unsubscribe', 'invalidate', 'query-started', 'query-delivered', 'query-discarded']);

/**
 * In development, the backend runs in this process and reports its live work (a key changed, a read
 * ran again) to the diagnostics sink. Pass those reports on to the browser over Vite's own
 * connection, where the client entry hands them to the devtools (`compiler/src/project/devtools.ts`).
 * A sink that was there before still gets everything. Returns the way to stop.
 */
export function forwardServerDiagnostics(vite: ViteDevServer): () => void {
  type Sink = { emit?: (domain: string, event: string, details: unknown) => void };
  const key = Symbol.for('auwla:diagnostics:v1');
  const realm = globalThis as typeof globalThis & { [key: symbol]: Sink | undefined };
  const previous = realm[key];
  const sink: Sink = {
    emit(domain, event, details) {
      previous?.emit?.(domain, event, details);
      if (domain !== 'live' || !SERVER_LIVE_EVENTS.has(event)) return;
      try {
        vite.ws.send({ type: 'custom', event: serverDiagnosticEvent, data: { event, details } });
      } catch { /* A closed connection must not change the server's work. */ }
    },
  };
  realm[key] = sink;
  return () => {
    if (realm[key] === sink) realm[key] = previous;
  };
}

export function isDocumentRequest(request: Request): boolean {
  const destination = request.headers.get('sec-fetch-dest');
  return (request.method === 'GET' || request.method === 'HEAD') &&
    (destination === 'document' || destination === 'iframe' ||
      (destination === null && request.headers.get('accept')?.includes('text/html') === true));
}

/** What Vite's error overlay shows. */
interface OverlayError {
  readonly message: string;
  readonly stack: string;
  readonly id?: string;
  readonly frame?: string;
  readonly plugin?: string;
  readonly loc?: { readonly file: string; readonly line: number; readonly column: number };
}

/**
 * An error loading the backend, as the terminal and the overlay show it. A compile error arrives
 * from Vite's module runner with the file, place and code frame the plugin gave it, and a stack
 * through the runner's own code. The mistake is in the author's file, so it is shown with that
 * frame and without the runner's stack.
 */
export function developmentError(error: unknown): { readonly text: string; readonly overlay: OverlayError } {
  const detail = error instanceof Error ? error : new Error(String(error));
  const fields = detail as Error & Partial<Omit<OverlayError, 'message' | 'stack'>>;
  if (typeof fields.frame !== 'string') {
    const stack = detail.stack ?? detail.message;
    return { text: stack, overlay: { message: detail.message, stack } };
  }
  const overlay: OverlayError = {
    message: detail.message, stack: '', frame: fields.frame,
    ...(typeof fields.id === 'string' ? { id: fields.id } : {}),
    ...(typeof fields.plugin === 'string' ? { plugin: fields.plugin } : {}),
    ...(fields.loc === undefined ? {} : { loc: fields.loc }),
  };
  return { text: `${detail.message}\n${fields.frame}`, overlay };
}

/** A script that opens Vite's error overlay, and reloads the page once the code changes. */
function overlayScript(clientUrl: string, overlay: OverlayError): string {
  const payload = JSON.stringify(overlay).replaceAll('<', '\\u003c');
  const client = JSON.stringify(clientUrl);
  return `<script type="module">
import { createHotContext, ErrorOverlay } from ${client};
const hot = createHotContext('/__aw/recovery');
hot.on('vite:afterUpdate', () => location.reload());
hot.on(${JSON.stringify(serverUpdateEvent)}, () => location.reload());
document.body.appendChild(new ErrorOverlay(${payload}));
</script>`;
}

/**
 * Keep development errors connected even when importing the backend fails. The overlay comes from
 * the tooling host directly: a failing backend can't be relied on to serve `/@vite/client`.
 */
export function recoveryDocument(vite: ViteDevServer, toolingOrigin: string, error: unknown): Response {
  const { text, overlay } = developmentError(error);
  vite.config.logger.error(text);
  const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Development error</title></head>
<body><h1>Development error</h1><p>Correct the code to reload this page automatically.</p>
${overlayScript(new URL(vite.config.base + '@vite/client', toolingOrigin).href, overlay)}</body></html>`;
  return new Response(html, { status: 500, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
  } });
}

/** Where the server finds `renderFailureOverlay` (`developmentRenderFailure` in the server package). */
export const DEVELOPMENT_RENDER_FAILURE = Symbol.for('auwla:development-render-failure');

/**
 * A page whose server render failed after it was sent, such as code that reads `window` while
 * rendering: the browser mounts it afresh, and Vite's overlay says why the server couldn't. The
 * server already logs it in the terminal. The page has loaded Vite's client from the working
 * backend, and the overlay uses that one: a second copy would define its element again, and fail.
 */
export function renderFailureOverlay(vite: ViteDevServer) {
  return (error: unknown, url: URL): string => {
    const { overlay } = developmentError(error);
    return overlayScript(vite.config.base + '@vite/client', {
      ...overlay,
      message: `Server render of ${url.pathname} failed, so the browser rendered the page instead: ${overlay.message}`,
    });
  };
}
