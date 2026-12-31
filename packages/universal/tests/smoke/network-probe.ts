/**
 * The network check: the main thread's web platform, exercised against the test server the
 * desktop check starts (`network-smoke.js`). Each step uses `fetch` and the rest as a browser
 * page would, and reports what it saw; the host compares the report with what a browser gives.
 */

/** What the check saw, step by step. Every value is plain data, so it can go to the host. */
export type NetworkReport = Record<string, unknown>;

/** Puts the picture at an address on the page. None where that takes more of the host than its network. */
let showPicture: ((address: string) => void) | undefined;

/** Run every step, in order, and report what each saw. A step that throws reports its error. */
export async function exerciseNetwork(show?: (address: string) => void): Promise<NetworkReport> {
  showPicture = show;
  const report: NetworkReport = {};

  for (const [name, step] of Object.entries(STEPS)) {
    try {
      report[name] = await step();
    } catch (error) {
      report[name] = { threw: describeError(error) };
    }
  }

  return report;
}

/** Each step, by the name its result is reported under. */
const STEPS: Record<string, () => Promise<unknown>> = {
  /** The JavaScript built-ins the main thread lacked, now present (`web-platform/builtins.ts`). */
  async builtins() {
    const copied = structuredClone({ when: new Date(0), tags: new Set(['a']), list: [1, { deep: true }] });
    return {
      at: [1, 2, 3].at(-1),
      hasOwn: Object.hasOwn({ key: 1 }, 'key'),
      replaceAll: 'a-b-c'.replaceAll('-', '+'),
      findLast: [1, 2, 3, 4].findLast((value) => value % 2 === 1),
      toSorted: [3, 1, 2].toSorted(),
      cause: (new Error('outer', { cause: 'inner' }) as Error & { cause?: unknown }).cause,
      clone: [copied.when.getTime(), [...copied.tags], copied.list],
      url: new URL('../b?x=1#top', 'http://example.com/a/c').href,
      search: new URLSearchParams({ q: 'two words' }).toString(),
      // The rest of the language's additions, and the URL parser's harder cases, on the engine
      // itself: the unit tests run them in Bun, whose engine has its own of each.
      toSpliced: ([1, 2, 3] as (number | string)[]).toSpliced(1, 1, 'x'),
      with: [1, 2, 3].with(-1, 9),
      typed: Array.from(new Uint8Array([3, 1, 2]).toSorted().with(0, 7)),
      grouped: Object.entries(Object.groupBy([1, 2, 3], (value) => (value % 2 ? 'odd' : 'even'))),
      mapGrouped: [...Map.groupBy([1, 2, 3], (value) => value > 1)],
      resolved: await (() => {
        const { promise, resolve } = Promise.withResolvers<string>();
        resolve('done');
        return promise;
      })(),
      wellFormed: ['a\ud800'.isWellFormed(), 'a\ud800'.toWellFormed()],
      causeOfSubclass: new (class extends Error {})('sub', { cause: 7 }).cause,
      domException: (() => {
        const error = new DOMException('stopped', 'AbortError');
        return [error.name, error.code, error instanceof Error];
      })(),
      base64: [btoa('hi'), atob('aGk=')],
      // Clearing no timer does nothing, and a timer passes its values on.
      timers: await new Promise((resolve) => {
        clearTimeout(undefined);
        clearInterval(undefined);
        const cancelled = setTimeout(() => resolve('not cancelled'));
        clearTimeout(cancelled);
        setTimeout((first: string, second: string) => resolve([first, second]), 5, 'one', 'two');
      }),
      hosts: [
        new URL('http://[0:0:0:0:0:0:13.1.68.3]/').host,
        new URL('http://0x7f.1/').host,
        new URL('https://BÜCHER.example/').host,
      ],
    };
  },

  /** The page's location is the app's server, and relative URLs resolve against it. */
  async location() {
    // The page's location (`window/location.ts`). The type checker knows no DOM here.
    const { location } = globalThis as unknown as { location: { origin: string; pathname: string } };
    return {
      // The test server's port changes from run to run; the host checks it is the server's.
      origin: location.origin,
      pathname: location.pathname,
      request: new Request('/notes?page=2').url.slice(location.origin.length),
    };
  },

  /** A plain GET of text, by a relative URL. */
  async text() {
    const response = await fetch('/text');
    return {
      status: response.status,
      ok: response.ok,
      type: response.type,
      contentType: response.headers.get('content-type'),
      path: new URL(response.url).pathname,
      body: await response.text(),
      bodyUsed: response.bodyUsed,
    };
  },

  /** A JSON POST: the server echoes what arrived. */
  async json() {
    const response = await fetch('/echo', {
      method: 'post',
      headers: { 'content-type': 'application/json', 'x-check': 'yes' },
      body: JSON.stringify({ title: 'Buy milk', done: false }),
    });
    return response.json();
  },

  /** Bytes that are not text, both ways: the server sends them back reversed. */
  async bytes() {
    const sent = new Uint8Array(256).map((_, index) => index);
    const response = await fetch('/reverse', { method: 'POST', body: sent });
    const received = new Uint8Array(await response.arrayBuffer());
    return {
      length: received.length,
      reversed: received.every((byte, index) => byte === 255 - index),
    };
  },

  /** A body that arrives in parts: each part is read as it comes, not at the end. */
  async stream() {
    const started = Date.now();
    const response = await fetch('/stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    const parts: { text: string; after: number }[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      parts.push({ text: decoder.decode(value, { stream: true }), after: Date.now() - started });
    }

    // The server waits 400 ms between its three parts: the first must arrive well before the last.
    return {
      text: parts.map((part) => part.text).join(''),
      arrivedApart: parts.length >= 2 && parts[parts.length - 1]!.after - parts[0]!.after >= 500,
    };
  },

  /** Async iteration over a body, as `for await` code reads one. */
  async iterate() {
    const response = await fetch('/stream');
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(chunk, { stream: true });
    }
    return text;
  },

  /** Aborting while the body arrives: the read fails, and the server sees the request end. */
  async abortBody() {
    const controller = new AbortController();
    const response = await fetch('/endless', { signal: controller.signal });
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();

    let readError: string | null = null;
    try {
      await reader.read();
    } catch (error) {
      readError = describeError(error);
    }

    // Give the host a moment to stop the request, then ask the server whether it saw it stop.
    await delay(300);
    const seen = await (await fetch('/endless-closed')).json();
    return { readError, serverSawClose: seen };
  },

  /** A timeout before the response starts: `fetch` itself rejects. */
  async timeout() {
    try {
      await fetch('/slow', { signal: AbortSignal.timeout(100) });
      return 'resolved';
    } catch (error) {
      return describeError(error);
    }
  },

  /** No server at the address: a `TypeError`, as a browser's network error is. */
  async refused() {
    try {
      await fetch('http://127.0.0.1:9/');
      return 'resolved';
    } catch (error) {
      return error instanceof TypeError ? 'TypeError' : describeError(error);
    }
  },

  /** No server for a socket: an error and then a close, which an app waits for to connect again. */
  async refusedSocket() {
    const socket = new WebSocket('ws://127.0.0.1:9/');
    return await new Promise((resolve) => {
      const heard: string[] = [];
      socket.addEventListener('error', () => heard.push('error'));
      socket.addEventListener('close', (event) => {
        heard.push(`close ${event.code}`);
        // Long enough for a second one to show.
        setTimeout(() => resolve(heard), 50);
      });
      setTimeout(() => resolve([...heard, 'never closed']), 3000);
    });
  },

  /** Each `Set-Cookie` header kept apart, and other repeated headers joined. */
  async headers() {
    const response = await fetch('/cookies');
    return {
      cookies: response.headers.getSetCookie(),
      joined: response.headers.get('x-many'),
    };
  },

  /** Redirects followed by default, and returned as they are with `redirect: 'manual'`. */
  async redirects() {
    const followed = await fetch('/redirect');
    const manual = await fetch('/redirect', { redirect: 'manual' });
    return {
      followed: [followed.status, followed.redirected, new URL(followed.url).pathname, await followed.text()],
      manual: [manual.status, manual.headers.get('location')],
    };
  },

  /**
   * Signing in, where the cookie comes on a redirect; then who the server takes later requests to be
   * from: one like any other, one told to go without, and one to another server (by name).
   */
  async signIn() {
    const who = async (url: string, init?: RequestInit) => (await fetch(url, init)).text();
    const signedIn = await fetch('/sign-in', { method: 'POST', body: 'name=ama' });
    return {
      signedIn: [signedIn.status, signedIn.redirected, new URL(signedIn.url).pathname, await signedIn.text()],
      later: await who('/me'),
      without: await who('/me', { credentials: 'omit' }),
      otherServer: await who(new URL('/me', location.href).href.replace('127.0.0.1', 'localhost')),
    };
  },

  /**
   * Pictures on the page, which Lynx loads by itself: who the server takes each request to be from. The second one is sent
   * on to another server, which must not hear of the first one's cookies.
   */
  async pictures() {
    if (showPicture === undefined) {
      return 'not here';
    }
    showPicture(new URL('/picture', location.href).href);
    showPicture(new URL('/picture-moved', location.href).href);
    for (let tries = 0; tries < 50; tries++) {
      const seen = await (await fetch('/pictures-seen')).json() as Record<string, string>;
      if (Object.keys(seen).length === 2) {
        return seen;
      }
      await delay(100);
    }
    return await (await fetch('/pictures-seen')).json();
  },

  /** A form with a file, sent as multipart; the server reports the fields it read. */
  async formData() {
    const form = new FormData();
    form.append('title', 'Trip notes');
    form.append('lines', 'one\ntwo');
    form.append('photo', new File([new Uint8Array([1, 2, 3])], 'photo.bin', { type: 'application/octet-stream' }));
    const response = await fetch('/form', { method: 'POST', body: form });
    return response.json();
  },

  /** A multipart response read back into fields (`Response.formData`). */
  async readForm() {
    const form = await (await fetch('/form-response')).formData();
    const file = form.get('file') as File;
    return { name: form.get('name'), file: [file.name, file.type, await file.text()] };
  },

  /** `clone()` gives two bodies to read, of a response still arriving. */
  async clone() {
    const response = await fetch('/stream');
    const copy = response.clone();
    return [await response.text(), await copy.text()];
  },

  /** A large body arrives whole. */
  async large() {
    const bytes = new Uint8Array(await (await fetch('/large')).arrayBuffer());
    return { length: bytes.length, last: bytes[bytes.length - 1] };
  },
};

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** An error's name and message, as plain text the report can carry. */
function describeError(error: unknown): string {
  if (error !== null && typeof error === 'object' && 'name' in error && 'message' in error) {
    return `${String(error.name)}: ${String(error.message)}`;
  }
  return String(error);
}
