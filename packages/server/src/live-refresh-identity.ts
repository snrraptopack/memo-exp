/**
 * Which live readers may use one another's results. The handler decides by what it reads: one
 * that never looks at the request or its state gives everyone with the same inputs the same
 * answer, and one that does is shared only between readers for whom those parts are equal.
 */
import type { ServerContext } from './http-router';

/** The parts of the context that belong to one request, which a handler has read so far. */
export interface RequestReads {
  request: boolean;
  state: boolean;
  platform: boolean;
}

/**
 * A Worker does a request's I/O only from that request's scope, and can't hand one request's
 * pending work to another. There a read is shared within one request only, and runs in its scope.
 */
export const IN_WORKER = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

/**
 * The context a live handler receives, recording in `reads` what it takes. Reading `request` for
 * any reason counts as reading all of it: a request can be handed on whole (`fetch(request)`),
 * with its cookies, where nothing can be observed.
 */
export function observedContext<TLocals extends object, TPlatform, TServices extends object>(
  context: ServerContext<TLocals, TPlatform, TServices>,
  request: Request,
  reads: RequestReads,
): ServerContext<TLocals, TPlatform, TServices> {
  return {
    get request() {
      reads.request = true;
      return request;
    },
    get state() {
      reads.state = true;
      return context.state;
    },
    get platform() {
      reads.platform = true;
      return context.platform;
    },
    // One request's own, as its request is.
    get requestId() {
      reads.request = true;
      return context.requestId;
    },
    url: context.url,
    params: context.params,
    services: context.services,
  };
}

const platformIds = new WeakMap<object, number>();
let nextPlatformId = 0;

function platformIdentity(value: unknown): unknown {
  if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
    let id = platformIds.get(value);
    if (id === undefined) {
      id = ++nextPlatformId;
      platformIds.set(value, id);
    }
    return id;
  }
  return [value];
}

const unsupported = Symbol('unsupported refresh input');

/** Include the shape of the observable data without invoking getters or toJSON. */
function comparable(value: unknown, seen: Set<object>, depth = 0): unknown {
  if (value === undefined) return ['undefined'];
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return ['number', String(value)];
    return Object.is(value, -0) ? ['number', '-0'] : value;
  }
  if (typeof value !== 'object' || depth > 16 || seen.size > 512 || seen.has(value)) throw unsupported;
  seen.add(value);

  const prototype = Object.getPrototypeOf(value);
  let kind: 'array' | 'object' | 'record';
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype) throw unsupported;
    kind = 'array';
  } else if (prototype === Object.prototype) {
    kind = 'object';
  } else if (prototype === null) {
    kind = 'record';
  } else {
    throw unsupported;
  }

  const fields = [];
  for (const field of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (typeof field !== 'string' || !descriptor || !('value' in descriptor)) throw unsupported;
    fields.push([
      field, descriptor.enumerable, descriptor.configurable, descriptor.writable,
      comparable(descriptor.value, seen, depth + 1),
    ]);
  }
  return [kind, Object.isExtensible(value), fields];
}

/**
 * The invalidation key can group many queries. Only equal inputs, and equal headers, request state
 * and platform where the handler has read them, can use the result of one of those queries. A
 * Node request's platform is its own (`{ incoming, outgoing }`), so a handler that reads it shares
 * with no other request. On a Worker the platform always counts (`IN_WORKER`).
 */
export function liveRefreshIdentity(
  key: string,
  context: ServerContext<object, unknown, object>,
  args: readonly unknown[],
  reads: RequestReads,
): string | undefined {
  try {
    const identity = JSON.stringify([
      key, context.url.href,
      reads.request ? [...context.request.headers] : null,
      comparable([
        args, context.params,
        ...(reads.platform || IN_WORKER ? [platformIdentity(context.platform)] : []),
        ...(reads.state ? [context.state] : []),
      ], new Set()),
    ]);
    return identity.length <= 32_768 ? identity : undefined;
  } catch {
    // For class instances, accessors, aliased objects and other opaque state,
    // leave the request's checks with its own handler.
    return undefined;
  }
}
