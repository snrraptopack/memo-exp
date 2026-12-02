/**
 * The live bus on Cloudflare Workers (FINALIZE L6, with L7's bus).
 *
 * Workers run an app in many isolates, and any request can reach any of them. On a process host each
 * instance holds its own readers and subscribes to the bus (`live-bus.ts`). A Worker can't: what a
 * request opens (a subscription, a stream) belongs to that request, and a change heard on one
 * request's subscription can't be written to another request's stream. A Durable Object can, which
 * is how WebSocket rooms already work (`websocket/ws-cloudflare.ts`). So:
 *
 * - The Worker sends every live request (`isLiveRequest`) to one Durable Object, `AuwlaLiveHost`,
 *   which runs the same app: every live reader is there.
 * - The app's bus is `cloudflareBus`: an isolate that changes data publishes by Durable Object RPC,
 *   which no HTTP request can call, and the live host hands the message to the app's hub as any bus
 *   delivers it, stamps included, so a page confirms its own change (`LiveHub.covers`).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { LiveBus } from './live-bus';
import { warn } from './warning';

/** The one live host of an app: every isolate reaches the same object by this name. */
export const LIVE_HOST_NAME = 'application';

interface LiveHostStub {
  fetch(request: Request): Promise<Response>;
  publish(message: string): Promise<void>;
}

interface LiveNamespace {
  getByName(name: string): LiveHostStub;
}

/** The binding's namespace. Making a stub (`getByName`) is only allowed inside a request. */
function namespaceOf(env: unknown, binding: string): LiveNamespace | undefined {
  const namespace = (env as Record<string, LiveNamespace | undefined> | undefined)?.[binding];
  return typeof namespace?.getByName === 'function' ? namespace : undefined;
}

function liveHostOf(env: unknown, binding: string): LiveHostStub | undefined {
  return namespaceOf(env, binding)?.getByName(LIVE_HOST_NAME);
}

/** The bus subscribers in this isolate: the live host hands them what other isolates publish. */
const receivers = new Set<(message: string) => void>();

/** Set while the live host runs: what it publishes needs no trip, its readers are here. */
const insideLiveHost = new AsyncLocalStorage<true>();

/**
 * A request the live host must answer: the shared session's stream and its control requests
 * (`/_aw/live`, below the app's base path too), and a read the browser streams live
 * (`x-aw-stream: live`).
 */
export function isLiveRequest(request: Request): boolean {
  return request.headers.get('x-aw-stream') === 'live' || new URL(request.url).pathname.endsWith('/_aw/live');
}

/** Sends a live request to the live host; null without the binding, when this isolate answers it. */
export function forwardLiveRequest(request: Request, env: unknown, binding: string): Promise<Response> | null {
  return liveHostOf(env, binding)?.fetch(request) ?? null;
}

let warnedMissing = false;

/**
 * The app's bus on Workers, through its live host. Undefined without the binding (a `wrangler.json`
 * written by hand): a live reader then hears only of changes made in its own isolate.
 */
export function cloudflareBus(env: unknown, binding: string): LiveBus | undefined {
  // `serve()` runs at the Worker's global scope: only look for the binding here.
  if (namespaceOf(env, binding) === undefined) {
    if (!warnedMissing) {
      warnedMissing = true;
      warn({
        what: `The Worker has no Durable Object binding '${binding}'`,
        why: 'Live readers hear of changes made on the app\'s other Worker isolates through that binding, so without it each one hears only of changes made in its own.',
        fix: 'Deploy with the wrangler.json the build writes, which declares the binding, or add it to your own Wrangler config.',
        code: 'AW-W006',
      });
    }
    return undefined;
  }
  return {
    publish(message) {
      if (insideLiveHost.getStore() === true) return;
      return liveHostOf(env, binding)!.publish(message);
    },
    subscribe(receive) {
      receivers.add(receive);
      return () => receivers.delete(receive);
    },
  };
}

type DurableObjectBase = new (state: never, env: never) => object;

interface Platform {
  readonly env: unknown;
  readonly executionCtx: unknown;
}

/**
 * The live host's class, built on Workers' `DurableObject` so that `publish` is an RPC method.
 * `dispatch` runs the app.
 */
export function cloudflareLiveHost(
  Base: DurableObjectBase,
  dispatch: (request: Request, platform: Platform) => Promise<Response>,
): new (state: unknown, env: unknown) => object {
  const Host = Base as unknown as new (state: unknown, env: unknown) => object;
  return class AuwlaLiveHost extends Host {
    readonly #platform: Platform;

    constructor(state: unknown, env: unknown) {
      super(state, env);
      // The object's state keeps it running for work after a response (`after`), as a Worker's
      // `executionCtx` does.
      this.#platform = { env, executionCtx: state };
    }

    fetch(request: Request): Promise<Response> {
      return insideLiveHost.run(true, () => dispatch(request, this.#platform));
    }

    /** A message another isolate published: to the app's hub, as any bus delivers one. */
    publish(message: string): void {
      insideLiveHost.run(true, () => {
        for (const receive of [...receivers]) receive(message);
      });
    }
  };
}
