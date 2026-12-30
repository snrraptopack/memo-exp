/**
 * Makes `new Request(request)` and `fetch(request)` take the request a built Node server gives its
 * application (`node-request.ts`). Node's own look inside a request, where only one it made has
 * anything, so they are given the real one. Everything else about them is Node's: each is the same one
 * behind a proxy, and `instanceof` answers as before.
 *
 * The generated host imports this before the application (`hostEntryModule`,
 * `compiler/src/server/delivery.ts`), so a library that keeps `fetch` as it loads keeps this one.
 */

/** On a `NodeRequest`: makes the real one. Shared, as a host and its bundle may each have a copy of this package. */
const REAL_REQUEST = Symbol.for('auwla:real-request');
const ACCEPTING = Symbol.for('auwla:accepts-node-requests');
/** Recorded once at built Node host startup so `inDevelopment()` skips per-request `process.env` FFI reads. */
const HOST_PRODUCTION = Symbol.for('auwla:host-production');

function real(input: unknown): unknown {
  return typeof input === 'object' && input !== null && REAL_REQUEST in input
    ? (input[REAL_REQUEST] as () => Request)()
    : input;
}

if (Reflect.get(globalThis, ACCEPTING) !== true) {
  Reflect.set(globalThis, ACCEPTING, true);
  if (typeof process !== 'undefined' && process.env.NODE_ENV !== 'development') {
    Reflect.set(globalThis, HOST_PRODUCTION, true);
  }
  const accepts: typeof Request = new Proxy(globalThis.Request, {
    construct(target, given: unknown[], self) {
      if (given.length > 0) given[0] = real(given[0]);
      // `self` is another class where one extends `Request`.
      return Reflect.construct(target, given, self === accepts ? target : self) as Request;
    },
  });
  globalThis.Request = accepts;
  globalThis.fetch = new Proxy(globalThis.fetch, {
    apply(target, self, given: unknown[]) {
      if (given.length > 0) given[0] = real(given[0]);
      return Reflect.apply(target, self, given) as Promise<Response>;
    },
  });
}

export {};
