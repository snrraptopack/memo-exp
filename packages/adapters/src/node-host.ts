/**
 * What a built Node server does with each request (`hostEntryModule`,
 * `compiler/src/server/delivery.ts`): Node's own request and response, handed to the application as
 * the web's (`node-request.ts`, `node-response.ts`), and at once where the application answers at once.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServerDrain, type ServerDrain } from './graceful';
import { discardRest, sendNodeResponse } from './node';
import type { NodeHeaders } from './node-headers';
import { NodeRequest } from './node-request';
import { NodeResponse } from './node-response';

type Answer = Response | undefined | Promise<Response | undefined>;
type Fetch = (request: Request, options?: unknown) => Answer;

export interface NodeBackend {
  fetch: Fetch;
  /** An application made with `serve()`, which takes its platform as `{ platform }`. */
  readonly installIntegration?: unknown;
}

export interface NodeHost {
  readonly listener: (incoming: IncomingMessage, outgoing: ServerResponse) => void;
  readonly drain: ServerDrain;
}

/** On `fetch`: the same, answering without a promise where it can (`@auwla/server`, `answer.ts`). */
const ANSWER = Symbol.for('auwla.answer');
/** How `@auwla/server` makes a response from a text while this host runs (`json-check.ts`). */
const TEXT_RESPONSE = Symbol.for('auwla:text-response');

export function createNodeHost(backend: NodeBackend): NodeHost {
  Reflect.set(globalThis, TEXT_RESPONSE, NodeResponse.of);
  // A request runs until its answer is sent, or its connection is gone.
  let pending = 0;
  const finished = (): void => { pending--; };
  const drain = createServerDrain({ pending: () => pending, liveFunctionsOnly: backend.installIntegration !== undefined });

  const answer = (request: Request, incoming: IncomingMessage, outgoing: ServerResponse): Answer => {
    const platform = { incoming, outgoing };
    const options = backend.installIntegration ? { platform } : platform;
    // Read each time: whoever puts another `fetch` in its place replaces both.
    const atOnce = Reflect.get(backend.fetch, ANSWER) as Fetch | undefined;
    return atOnce === undefined ? backend.fetch(request, options) : atOnce(request, options);
  };

  return {
    drain,
    listener(incoming, outgoing) {
      pending++;
      outgoing.once('close', finished);
      try {
        const request = new NodeRequest(incoming) as unknown as Request;
        const response = drain.track(request, () => answer(request, incoming, outgoing));
        if (typeof (response as { then?: unknown } | undefined)?.then === 'function') {
          (response as Promise<Response | undefined>)
            .then((late) => send(late, outgoing))
            .then(undefined, (error: unknown) => fail(error, outgoing));
        } else {
          send(response as Response | undefined, outgoing)?.then(undefined, (error: unknown) => fail(error, outgoing));
        }
      } catch (error) {
        fail(error, outgoing);
      }
    },
  };
}

/** Sends the response: at once when it was made from a text or cached bytes, and otherwise as its body is read. */
function send(response: Response | undefined, outgoing: ServerResponse): Promise<void> | undefined {
  if (response === undefined) return sendNodeResponse(new Response('Not Found', { status: 404 }), outgoing);
  const direct = NodeResponse.bodyOf(response);
  if (direct === undefined) return sendNodeResponse(response, outgoing);
  if (!outgoing.req.complete) outgoing.once('finish', () => discardRest(outgoing.req));

  const { body } = direct;
  const record = (response.headers as unknown as NodeHeaders).record;
  if (body === null) {
    if (record !== undefined) {
      outgoing.writeHead(response.status, record);
    } else {
      const cookies = response.headers.getSetCookie();
      for (const [name, value] of response.headers) if (name !== 'set-cookie') outgoing.setHeader(name, value);
      if (cookies.length > 0) outgoing.setHeader('set-cookie', cookies);
      outgoing.statusCode = response.status;
    }
    outgoing.end();
    return undefined;
  }

  const length = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength;
  if (record !== undefined) {
    outgoing.writeHead(response.status, Object.hasOwn(record, 'content-length') ? record : { ...record, 'content-length': length });
  } else {
    const cookies = response.headers.getSetCookie();
    for (const [name, value] of response.headers) if (name !== 'set-cookie') outgoing.setHeader(name, value);
    if (cookies.length > 0) outgoing.setHeader('set-cookie', cookies);
    outgoing.setHeader('content-length', length);
    outgoing.statusCode = response.status;
  }
  outgoing.end(body);
  return undefined;
}

/** The application itself failed: one made with `serve()` answers its own failures. */
function fail(error: unknown, outgoing: ServerResponse): void {
  console.error(error);
  if (outgoing.headersSent) {
    outgoing.destroy(error instanceof Error ? error : undefined);
    return;
  }
  // What the failed answer had set, its cookies among them, isn't this one's.
  for (const name of outgoing.getHeaderNames()) outgoing.removeHeader(name);
  outgoing.statusCode = 500;
  outgoing.statusMessage = '';
  outgoing.end('Internal Server Error');
}
