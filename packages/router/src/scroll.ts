/**
 * @auwla/router — Deterministic scroll position restoration coordinator.
 *
 * Manages history-keyed scroll positions, hash navigation, and manual scroll
 * restoration across single-page transitions.
 */
import { getActiveApplicationRuntime, isRenderReady, runWithApplicationRuntime } from '@auwla/runtime';
import { browserWindow } from './route-environment';
import type { ScrollPolicy } from './scroll-policy';

export interface ScrollPosition {
  readonly x: number;
  readonly y: number;
}

/**
 * Every saved offset, as one JSON array of `[key, x, y]`, oldest first. It is read once, when a
 * reload or a return to the document first needs an offset, and written once, when the page is
 * hidden: navigating never touches storage, whose calls are synchronous.
 */
const SESSION_STORAGE_POSITIONS = '__aw_scroll#positions';
const MAX_SAVED_POSITIONS = 100;

export interface ScrollCoordinatorOptions {
  readonly window?: Window;
  readonly document?: Document;
  readonly history?: History;
  readonly policy?: () => ScrollPolicy | undefined;
}

export interface ScrollCoordinator {
  /** Capture current viewport scroll offset for the specified history key. */
  capture(key?: string | null): void;
  /** Restore after optional renderer readiness; obsolete work is cancelled. */
  restore(
    url: URL,
    type: 'load' | 'push' | 'replace' | 'pop',
    key?: string | null,
    ready?: PromiseLike<void>,
  ): void;
  /** Attach the browser's committed key without scheduling a second scroll. */
  retarget(key: string): void;
  /** Restore in the destination view, after its DOM commit and before browser capture. */
  beforeTransitionCapture(finished: Promise<void>, skip?: () => void): void;
  /** Cancel work belonging to an obsolete destination. */
  cancel(): void;
  /** Connect global scroll and navigation listeners. Returns a disconnect callback. */
  connect(): () => void;
  /** Clear in-memory snapshots and release listeners. */
  dispose(): void;
}

/** The offsets an earlier document stored, oldest first. Invalid entries are skipped. */
function readStoredPositions(storage: Storage): Array<[string, ScrollPosition]> {
  const positions: Array<[string, ScrollPosition]> = [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SESSION_STORAGE_POSITIONS) ?? '[]');
    if (!Array.isArray(parsed)) return positions;
    for (const entry of parsed) {
      if (!Array.isArray(entry)) continue;
      const [key, x, y] = entry as unknown[];
      if (typeof key === 'string' && Number.isFinite(x) && Number.isFinite(y)) {
        positions.push([key, { x: x as number, y: y as number }]);
      }
    }
  } catch {
    // Restricted storage or a corrupted value starts with nothing saved.
  }
  return positions;
}

function findHashElement(doc: Document, hash: string): Element | null {
  if (hash === '' || hash === '#') return null;
  const rawId = hash.startsWith('#') ? hash.slice(1) : hash;
  let decodedId: string;
  try { decodedId = decodeURIComponent(rawId); }
  catch { decodedId = rawId; }
  return (
    doc.getElementById(decodedId) ??
    doc.getElementsByName(decodedId)[0] ?? null
  );
}

export function createScrollCoordinator(
  options: ScrollCoordinatorOptions = {},
): ScrollCoordinator {
  // The router says when it drives no browser page: then there may be a `window` that is not its to scroll (`runtime.ts`).
  const win = 'window' in options ? options.window : browserWindow();
  const doc = options.document ?? win?.document;
  const history = options.history ?? win?.history;
  let storage: Storage | undefined;
  try { storage = win?.sessionStorage; } catch { /* Restricted storage. */ }

  /** Offsets by history key, least recently saved first, at most `MAX_SAVED_POSITIONS`. */
  const memoryPositions = new Map<string, ScrollPosition>();
  /**
   * The offset each page (path and query) had when it was last left, for links back to it.
   * Memory only: a reload or a full-page sign-out starts every page at the top again.
   */
  const pagePositions = new Map<string, ScrollPosition>();
  /** Whether the offsets in session storage have been merged into `memoryPositions`. */
  let storageRead = false;
  /** Whether `memoryPositions` has offsets session storage does not have yet. */
  let unsaved = false;
  let activeKey: string | null = null;
  let activePage: string | null = null;
  /** The page shown when the current navigation began, set by `capture`. */
  let leftPage: string | null = null;
  let previousScrollRestoration: ScrollRestoration | undefined;
  let pendingFrame: number | null = null;
  let connected = false;
  let disposed = false;
  let awaitingRestoration = false;
  let generation = 0;
  let pendingRestore: ((finished: Promise<void>) => void) | undefined;
  let waitingPosition: ScrollPosition | undefined;
  let skipMotion: (() => void) | undefined;
  let smoothing = false;
  /**
   * The page scrolled since the smooth restore began, so it is animating. A smooth scroll to where
   * the page already is moves nothing, and Firefox then sends no `scrollend`: `smoothing` stays set,
   * and stopping that "animation" at the person's first wheel turn would snap the page back to where
   * it was, cancelling their scroll.
   */
  let smoothMoved = false;
  const scheduledRestores = new Set<() => void>();
  let hashObserver: MutationObserver | null = null;
  let disconnectListeners: (() => void) | null = null;

  function cancelRestore(): void {
    generation++;
    awaitingRestoration = false;
    pendingRestore = undefined;
    waitingPosition = undefined;
    if (smoothing && smoothMoved && win !== undefined) {
      const { x, y } = currentPosition();
      win.scrollTo({ left: x, top: y, behavior: 'instant' });
    }
    smoothing = false;
    smoothMoved = false;
    for (const cancel of scheduledRestores) {
      cancel();
    }
    scheduledRestores.clear();
    hashObserver?.disconnect();
    hashObserver = null;
  }

  function yieldToScroll(): void {
    const skip = skipMotion;
    skipMotion = undefined;
    cancelRestore();
    skip?.();
  }

  function schedule(fn: () => void, token: number, delay = 0): void {
    if (win === undefined || disposed || token !== generation) {
      return;
    }
    let ran = false;
    let cancel: (() => void) | undefined;
    const run = () => {
      ran = true;
      if (cancel !== undefined) {
        scheduledRestores.delete(cancel);
      }
      if (!disposed && token === generation) {
        fn();
      }
    };

    if (delay === 0 && typeof win.requestAnimationFrame === 'function') {
      const handle = win.requestAnimationFrame(run);
      cancel = () => win.cancelAnimationFrame?.(handle);
    } else {
      const handle = setTimeout(run, delay);
      cancel = () => clearTimeout(handle);
    }
    // Test adapters may run synchronously; do not retain a completed handle.
    if (!ran) {
      scheduledRestores.add(cancel);
    }
  }

  function currentPosition(): ScrollPosition {
    if (win === undefined) return { x: 0, y: 0 };
    return {
      x: win.scrollX ?? win.pageXOffset ?? 0,
      y: win.scrollY ?? win.pageYOffset ?? 0,
    };
  }

  function movedWhileWaiting(): boolean {
    if (waitingPosition === undefined) {
      return false;
    }
    const { x, y } = currentPosition();
    return x !== waitingPosition.x || y !== waitingPosition.y;
  }

  /**
   * Merges what an earlier document stored, once. Those offsets are older than any this document
   * saved, so they go first, and this document's win for a key both have.
   */
  function readStorage(): void {
    if (storageRead) return;
    storageRead = true;
    if (storage === undefined) return;
    const stored = readStoredPositions(storage);
    if (stored.length === 0) return;
    const saved = [...memoryPositions];
    memoryPositions.clear();
    for (const [key, position] of stored) memoryPositions.set(key, position);
    // Deleting first moves this document's keys after the stored ones.
    for (const [key] of saved) memoryPositions.delete(key);
    for (const [key, position] of saved) memoryPositions.set(key, position);
    while (memoryPositions.size > MAX_SAVED_POSITIONS) {
      memoryPositions.delete(memoryPositions.keys().next().value!);
    }
  }

  /**
   * Stores every saved offset, so a reload, or a return to this document from another, can
   * restore any entry of it. It runs when the page is hidden, which comes before either.
   */
  function writeStorage(): void {
    if (storage === undefined || !unsaved) return;
    readStorage();
    const entries: Array<[string, number, number]> = [];
    for (const [key, position] of memoryPositions) entries.push([key, position.x, position.y]);
    try {
      storage.setItem(SESSION_STORAGE_POSITIONS, JSON.stringify(entries));
      unsaved = false;
    } catch {
      // QuotaExceeded or restricted storage — fail silently.
    }
  }

  function savePosition(key: string, pos: ScrollPosition): void {
    // Saved again, an entry becomes the newest, so the bound drops the one left longest ago.
    memoryPositions.delete(key);
    if (memoryPositions.size >= MAX_SAVED_POSITIONS) {
      memoryPositions.delete(memoryPositions.keys().next().value!);
    }
    memoryPositions.set(key, pos);
    unsaved = true;
  }

  function pageOf(url: URL): string {
    return `${url.pathname}${url.search}`;
  }

  /** Remembers where `page` was left. The newest pages are kept, up to the same bound as entries. */
  function rememberPage(page: string, pos: ScrollPosition): void {
    pagePositions.delete(page);
    if (pagePositions.size >= MAX_SAVED_POSITIONS) {
      const oldest = pagePositions.keys().next().value;
      if (oldest !== undefined) pagePositions.delete(oldest);
    }
    pagePositions.set(page, pos);
  }

  /**
   * Where a link to `page` should land: where the person left it, so a section reached from
   * the navigation opens where they were, as an app's tabs do. A link to the page already
   * shown, or to one not visited yet, goes to the top.
   */
  function linkPosition(page: string, leaving: string | null): ScrollPosition {
    if (page !== leaving) {
      const remembered = pagePositions.get(page);
      if (remembered !== undefined) return remembered;
    }
    return { x: 0, y: 0 };
  }

  function getPosition(key: string): ScrollPosition | undefined {
    const memory = memoryPositions.get(key);
    if (memory !== undefined || storageRead) return memory;
    readStorage();
    return memoryPositions.get(key);
  }

  function onScroll(): void {
    if (disposed) {
      return;
    }
    if (smoothing) smoothMoved = true;
    if (awaitingRestoration) {
      if (!movedWhileWaiting()) {
        return;
      }
      yieldToScroll();
    }
    if (activeKey === null) return;
    if (pendingFrame !== null) return;
    const key = activeKey;
    const token = generation;
    let ran = false;
    const run = () => {
      ran = true;
      pendingFrame = null;
      if (!disposed && key === activeKey && token === generation) {
        savePosition(key, currentPosition());
      }
    };
    const handle = win?.requestAnimationFrame !== undefined
      ? win.requestAnimationFrame(run)
      : setTimeout(run, 0) as unknown as number;
    if (!ran) pendingFrame = handle;
  }

  /**
   * `pagehide` keeps back/forward cache eligibility, unlike `beforeunload`.
   *
   * The entry goes back to the browser's own restoration: a reload, or a return that loads the
   * document again, then opens at the old position at the first paint. Left in `manual`, the page
   * would show at the top until the app had started and the restore below had run, then jump.
   */
  function onPageHide(): void {
    if (disposed) return;
    if (activeKey !== null && !awaitingRestoration) savePosition(activeKey, currentPosition());
    writeStorage();
    if (connected) setScrollRestoration('auto');
  }

  /** Back from the back/forward cache: the same document again, whose navigations are the app's. */
  function onPageShow(event: Event): void {
    if (!disposed && connected && (event as PageTransitionEvent).persisted) setScrollRestoration('manual');
  }

  /**
   * The browser restores a loading document's position as its content arrives. Taking over before
   * the document has loaded would stop that halfway, so the app takes over once it has; its own
   * restore (`restore`, type `load`) goes to the same saved position meanwhile.
   */
  function onLoad(): void {
    if (!disposed && connected) setScrollRestoration('manual');
  }

  function setScrollRestoration(mode: ScrollRestoration): void {
    if (history === undefined || !('scrollRestoration' in history)) return;
    try {
      history.scrollRestoration = mode;
    } catch {
      // Some custom or mock history objects may reject assignment.
    }
  }

  function onVisibilityChange(): void {
    if (doc?.visibilityState === 'hidden') onPageHide();
  }

  /**
   * A wheel that moves the page up or down is the person scrolling, which wins over a pending
   * restore. A mostly sideways one is not: a touchpad swipe back sends those, and some arrive
   * after the entry has changed, when they would cancel the very restore the swipe asked for.
   */
  function onWheel(event: Event): void {
    const wheel = event as WheelEvent;
    if (Math.abs(wheel.deltaX ?? 0) > Math.abs(wheel.deltaY ?? 0)) return;
    yieldToScroll();
  }

  function onScrollIntent(event: Event): void {
    const key = (event as KeyboardEvent).key;
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(key)) {
      yieldToScroll();
    }
  }

  function onScrollEnd(): void {
    smoothing = false;
  }

  return {
    capture(key) {
      if (disposed) return;
      const targetKey = key ?? activeKey;
      // Capturing the shown entry means it is being left.
      if (targetKey === activeKey) leftPage = activePage;
      if (awaitingRestoration && targetKey === activeKey) return;
      if (targetKey !== null && targetKey !== undefined) {
        const position = currentPosition();
        savePosition(targetKey, position);
        if (targetKey === activeKey && activePage !== null) rememberPage(activePage, position);
      }
    },

    cancel: cancelRestore,

    retarget(key) {
      activeKey = key;
    },

    beforeTransitionCapture(finished, skip) {
      if (skip !== undefined) {
        skipMotion = skip;
        const release = () => {
          if (skipMotion === skip) {
            skipMotion = undefined;
          }
        };
        void finished.then(release, release);
      }
      pendingRestore?.(finished);
    },

    restore(url, type, key, ready) {
      if (disposed) return;
      cancelRestore();
      const token = generation;
      const application = getActiveApplicationRuntime();
      activeKey = key ?? null;
      const page = pageOf(url);
      activePage = page;
      const leavingPage = leftPage;
      if (win === undefined) return;
      if (ready === undefined && options.policy === undefined && !url.hash &&
        (type === 'replace' || type === 'load' && (key == null || getPosition(key) === undefined))) {
        return;
      }
      awaitingRestoration = true;
      let waiting = ready !== undefined;
      let finished: Promise<void> | undefined;
      let applied = false;

      const apply = () => {
        if (disposed || token !== generation || waiting || applied) {
          return;
        }
        applied = true;
        pendingRestore = undefined;
        const decision = runWithApplicationRuntime(application, () => {
          const policy = options.policy?.();
          return typeof policy === 'function'
            ? policy({ type, url: new URL(url.href), transition: finished !== undefined })
            : policy ?? 'default';
        });
        if (decision === 'preserve') {
          awaitingRestoration = false;
          return;
        }

        const settings = typeof decision === 'object' ? decision : undefined;
        const top = decision === 'top' || settings?.position === 'top';
        const afterTransition = settings?.timing === 'after-transition';
        const requestedDelay = settings?.delay ?? 0;
        const delay = Number.isFinite(requestedDelay) ? Math.min(Math.max(requestedDelay, 0), 2_147_483_647) : 0;
        let behavior = settings?.behavior;
        if ((finished !== undefined && !afterTransition && delay === 0) || top && behavior === undefined ||
          behavior === 'smooth' && win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          behavior = 'instant';
        }

        const move = ({ x, y }: ScrollPosition) => {
          awaitingRestoration = false;
          smoothing = behavior === 'smooth';
          smoothMoved = false;
          if (behavior === undefined) {
            win.scrollTo(x, y);
          } else {
            win.scrollTo({ left: x, top: y, behavior });
          }
        };

        const restoreDestination = () => {
          // A scrollbar drag can move the viewport before its scroll event is delivered.
          if (movedWhileWaiting()) {
            yieldToScroll();
            return;
          }
          waitingPosition = undefined;

          // The default gives a saved Back/Forward or reload position precedence over a hash.
          const saved = !top && (type === 'pop' || type === 'load') && activeKey !== null
            ? getPosition(activeKey) : undefined;
          if (saved !== undefined) {
            move(saved);
            return;
          }

          if (url.hash !== '' && url.hash !== '#' && doc !== undefined) {
            const tryHash = () => {
              if (disposed || token !== generation) {
                return true;
              }
              const element = findHashElement(doc, url.hash);
              if (element === null) {
                return false;
              }
              hashObserver?.disconnect();
              hashObserver = null;
              awaitingRestoration = false;
              smoothing = behavior === 'smooth';
              smoothMoved = false;
              element.scrollIntoView(behavior === undefined ? { block: 'start' } : { block: 'start', behavior });
              return true;
            };
            if (tryHash()) {
              return;
            }
            const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
            if (Observer !== undefined && doc.documentElement != null) {
              hashObserver = new Observer(() => { tryHash(); });
              hashObserver.observe(doc.documentElement, {
                childList: true, subtree: true, attributes: true,
                attributeFilter: ['id', 'name'],
              });
            } else {
              awaitingRestoration = false;
            }
            return;
          }

          if (top || type === 'pop') {
            move({ x: 0, y: 0 });
          } else if (type === 'push') {
            move(linkPosition(page, leavingPage));
          } else {
            awaitingRestoration = false;
          }
        };

        // Take the starting position after evaluating the policy, which may put the new page
        // at the top. Only movement during the wait can override the queued scroll.
        if ((afterTransition && finished !== undefined) || delay > 0) {
          waitingPosition = currentPosition();
        }
        const scheduleRestore = () => schedule(restoreDestination, token, delay);
        if (afterTransition && finished !== undefined) {
          void finished.then(scheduleRestore, scheduleRestore);
        } else if (delay > 0) {
          scheduleRestore();
        } else {
          restoreDestination();
        }
      };

      pendingRestore = transition => {
        finished = transition;
        if (ready !== undefined && isRenderReady(ready)) {
          waiting = false;
        }
        apply();
      };
      if (ready === undefined) schedule(apply, token);
      else void Promise.resolve(ready).then(() => {
        waiting = false;
        schedule(apply, token);
      }, () => {
        if (token === generation) cancelRestore();
      });
    },

    connect() {
      if (disposed) throw new Error('Cannot connect a disposed scroll coordinator');
      if (connected) return () => {};
      connected = true;

      if (history !== undefined && 'scrollRestoration' in history) {
        previousScrollRestoration = history.scrollRestoration;
        // A document still loading may be restoring its position itself (`onLoad`).
        if (win === undefined || doc === undefined || doc.readyState === 'complete') setScrollRestoration('manual');
        else win.addEventListener('load', onLoad, { once: true });
      }

      if (win !== undefined) {
        win.addEventListener('scroll', onScroll, { passive: true });
        win.addEventListener('scrollend', onScrollEnd);
        win.addEventListener('pagehide', onPageHide);
        win.addEventListener('pageshow', onPageShow);
        // User intent takes precedence over a target appearing much later.
        win.addEventListener('wheel', onWheel, { passive: true });
        win.addEventListener('touchstart', yieldToScroll, { passive: true });
        win.addEventListener('keydown', onScrollIntent);
      }
      doc?.addEventListener?.('visibilitychange', onVisibilityChange);

      disconnectListeners = () => {
        if (!connected) return;
        connected = false;
        cancelRestore();

        if (pendingFrame !== null && win !== undefined) {
          if (win.cancelAnimationFrame !== undefined) win.cancelAnimationFrame(pendingFrame);
          else clearTimeout(pendingFrame);
          pendingFrame = null;
        }

        if (
          history !== undefined &&
          previousScrollRestoration !== undefined &&
          'scrollRestoration' in history
        ) {
          try {
            history.scrollRestoration = previousScrollRestoration;
          } catch {
            // Ignore failure on restoration.
          }
        }

        if (win !== undefined) {
          win.removeEventListener('scroll', onScroll);
          win.removeEventListener('scrollend', onScrollEnd);
          win.removeEventListener('pagehide', onPageHide);
          win.removeEventListener('pageshow', onPageShow);
          win.removeEventListener('load', onLoad);
          win.removeEventListener('wheel', onWheel);
          win.removeEventListener('touchstart', yieldToScroll);
          win.removeEventListener('keydown', onScrollIntent);
        }
        doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      };
      return disconnectListeners;
    },

    dispose() {
      if (disposed) return;
      // A runtime created after this one in the same document can still restore its entries.
      writeStorage();
      disconnectListeners?.();
      disposed = true;
      cancelRestore();
      memoryPositions.clear();
      pagePositions.clear();
      activeKey = null;
      activePage = null;
      leftPage = null;
      if (pendingFrame !== null && win !== undefined) {
        if (win.cancelAnimationFrame !== undefined) win.cancelAnimationFrame(pendingFrame);
        else clearTimeout(pendingFrame);
        pendingFrame = null;
      }
    },
  };
}
