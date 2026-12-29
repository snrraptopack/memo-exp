/**
 * @auwla/router — Deterministic scroll position restoration coordinator.
 */
import { getActiveApplicationRuntime, isRenderReady, runWithApplicationRuntime } from '@auwla/runtime';
import type { ScrollPolicy } from './scroll-policy';

export interface ScrollPosition {
  readonly x: number;
  readonly y: number;
}

const SESSION_STORAGE_POSITIONS = '__aw_scroll#positions';
const MAX_SAVED_POSITIONS = 100;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

export interface ScrollCoordinatorOptions {
  readonly window?: Window;
  readonly document?: Document;
  readonly history?: History;
  readonly policy?: () => ScrollPolicy | undefined;
}

export interface ScrollCoordinator {
  capture(key?: string | null): void;
  restore(url: URL, type: 'load' | 'push' | 'replace' | 'pop', key?: string | null, ready?: PromiseLike<void>): void;
  retarget(key: string): void;
  beforeTransitionCapture(finished: Promise<void>, skip?: () => void): void;
  cancel(): void;
  connect(): () => void;
  dispose(): void;
}

function readStoredPositions(storage: Storage): Array<[string, ScrollPosition]> {
  const positions: Array<[string, ScrollPosition]> = [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SESSION_STORAGE_POSITIONS) ?? '[]');
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1]) && Number.isFinite(entry[2])) {
          positions.push([entry[0], { x: entry[1] as number, y: entry[2] as number }]);
        }
      }
    }
  } catch { /* Restricted or corrupted storage. */ }
  return positions;
}

function findHashElement(doc: Document, hash: string): Element | null {
  if (!hash || hash === '#') return null;
  const rawId = hash.startsWith('#') ? hash.slice(1) : hash;
  let id = rawId;
  try { id = decodeURIComponent(rawId); } catch { /* malformed URI */ }
  return doc.getElementById(id) ?? doc.getElementsByName(id)[0] ?? null;
}

function putBounded(map: Map<string, ScrollPosition>, key: string, pos: ScrollPosition): void {
  map.delete(key);
  if (map.size >= MAX_SAVED_POSITIONS) map.delete(map.keys().next().value!);
  map.set(key, pos);
}

export function createScrollCoordinator(options: ScrollCoordinatorOptions = {}): ScrollCoordinator {
  const win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  const doc = options.document ?? win?.document;
  const history = options.history ?? win?.history;
  let storage: Storage | undefined;
  try { storage = win?.sessionStorage; } catch { /* Restricted storage. */ }

  const memoryPositions = new Map<string, ScrollPosition>();
  const pagePositions = new Map<string, ScrollPosition>();
  let storageRead = false;
  let unsaved = false;
  let activeKey: string | null = null;
  let activePage: string | null = null;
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
  let smoothMoved = false;
  const scheduledRestores = new Set<() => void>();
  let hashObserver: MutationObserver | null = null;
  let disconnectListeners: (() => void) | null = null;

  const currentPosition = (): ScrollPosition => win === undefined
    ? { x: 0, y: 0 }
    : { x: win.scrollX ?? win.pageXOffset ?? 0, y: win.scrollY ?? win.pageYOffset ?? 0 };

  const movedWhileWaiting = (): boolean => {
    if (waitingPosition === undefined) return false;
    const { x, y } = currentPosition();
    return x !== waitingPosition.x || y !== waitingPosition.y;
  };

  function clearPendingFrame(): void {
    if (pendingFrame === null || win === undefined) return;
    if (win.cancelAnimationFrame !== undefined) win.cancelAnimationFrame(pendingFrame);
    else clearTimeout(pendingFrame);
    pendingFrame = null;
  }

  function setScrollRestoration(mode: ScrollRestoration): void {
    if (history !== undefined && 'scrollRestoration' in history) {
      try { history.scrollRestoration = mode; } catch { /* read-only mock */ }
    }
  }

  function cancelRestore(): void {
    generation++;
    awaitingRestoration = false;
    pendingRestore = undefined;
    waitingPosition = undefined;
    if (smoothing && smoothMoved && win !== undefined) {
      const { x, y } = currentPosition();
      win.scrollTo({ left: x, top: y, behavior: 'instant' });
    }
    smoothing = smoothMoved = false;
    for (const cancel of scheduledRestores) cancel();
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
    if (win === undefined || disposed || token !== generation) return;
    let ran = false;
    let cancel: (() => void) | undefined;
    const run = () => {
      ran = true;
      if (cancel !== undefined) scheduledRestores.delete(cancel);
      if (!disposed && token === generation) fn();
    };
    if (delay === 0 && typeof win.requestAnimationFrame === 'function') {
      const handle = win.requestAnimationFrame(run);
      cancel = () => win.cancelAnimationFrame?.(handle);
    } else {
      const handle = setTimeout(run, delay);
      cancel = () => clearTimeout(handle);
    }
    if (!ran) scheduledRestores.add(cancel);
  }

  function readStorage(): void {
    if (storageRead) return;
    storageRead = true;
    if (storage === undefined) return;
    const stored = readStoredPositions(storage);
    if (stored.length === 0) return;
    const saved = [...memoryPositions];
    memoryPositions.clear();
    for (const [key, pos] of stored) memoryPositions.set(key, pos);
    for (const [key, pos] of saved) { memoryPositions.delete(key); memoryPositions.set(key, pos); }
    while (memoryPositions.size > MAX_SAVED_POSITIONS) memoryPositions.delete(memoryPositions.keys().next().value!);
  }

  function writeStorage(): void {
    if (storage === undefined || !unsaved) return;
    readStorage();
    const entries: Array<[string, number, number]> = [];
    for (const [key, pos] of memoryPositions) entries.push([key, pos.x, pos.y]);
    try { storage.setItem(SESSION_STORAGE_POSITIONS, JSON.stringify(entries)); unsaved = false; } catch { /* quota */ }
  }

  function savePosition(key: string, pos: ScrollPosition): void {
    putBounded(memoryPositions, key, pos);
    unsaved = true;
  }

  function getPosition(key: string): ScrollPosition | undefined {
    const memory = memoryPositions.get(key);
    if (memory !== undefined || storageRead) return memory;
    readStorage();
    return memoryPositions.get(key);
  }

  const onScroll = (): void => {
    if (disposed) return;
    if (smoothing) smoothMoved = true;
    if (awaitingRestoration) {
      if (!movedWhileWaiting()) return;
      yieldToScroll();
    }
    if (activeKey === null || pendingFrame !== null) return;
    const key = activeKey;
    const token = generation;
    let ran = false;
    const run = () => {
      ran = true;
      pendingFrame = null;
      if (!disposed && key === activeKey && token === generation) savePosition(key, currentPosition());
    };
    const handle = win?.requestAnimationFrame !== undefined
      ? win.requestAnimationFrame(run)
      : setTimeout(run, 0) as unknown as number;
    if (!ran) pendingFrame = handle;
  };

  const onPageHide = (): void => {
    if (disposed) return;
    if (activeKey !== null && !awaitingRestoration) savePosition(activeKey, currentPosition());
    writeStorage();
    if (connected) setScrollRestoration('auto');
  };

  const onPageShow = (event: Event): void => {
    if (!disposed && connected && (event as PageTransitionEvent).persisted) setScrollRestoration('manual');
  };

  const onLoad = (): void => {
    if (!disposed && connected) setScrollRestoration('manual');
  };

  const onVisibilityChange = (): void => {
    if (doc?.visibilityState === 'hidden') onPageHide();
  };

  const onWheel = (event: Event): void => {
    const wheel = event as WheelEvent;
    if (Math.abs(wheel.deltaX ?? 0) <= Math.abs(wheel.deltaY ?? 0)) yieldToScroll();
  };

  const onScrollIntent = (event: Event): void => {
    if (SCROLL_KEYS.has((event as KeyboardEvent).key)) yieldToScroll();
  };

  const onScrollEnd = (): void => { smoothing = false; };

  const winListeners: ReadonlyArray<readonly [string, EventListener, AddEventListenerOptions?]> = [
    ['scroll', onScroll, { passive: true }],
    ['scrollend', onScrollEnd],
    ['pagehide', onPageHide],
    ['pageshow', onPageShow],
    ['wheel', onWheel, { passive: true }],
    ['touchstart', yieldToScroll, { passive: true }],
    ['keydown', onScrollIntent],
  ];

  return {
    capture(key) {
      if (disposed) return;
      const targetKey = key ?? activeKey;
      if (targetKey === activeKey) leftPage = activePage;
      if (awaitingRestoration && targetKey === activeKey) return;
      if (targetKey != null) {
        const pos = currentPosition();
        savePosition(targetKey, pos);
        if (targetKey === activeKey && activePage !== null) putBounded(pagePositions, activePage, pos);
      }
    },

    cancel: cancelRestore,

    retarget(key) { activeKey = key; },

    beforeTransitionCapture(finished, skip) {
      if (skip !== undefined) {
        skipMotion = skip;
        const release = () => { if (skipMotion === skip) skipMotion = undefined; };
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
      const page = `${url.pathname}${url.search}`;
      activePage = page;
      const leavingPage = leftPage;
      if (win === undefined) return;
      if (ready === undefined && options.policy === undefined && !url.hash &&
        (type === 'replace' || (type === 'load' && (key == null || getPosition(key) === undefined)))) {
        return;
      }
      awaitingRestoration = true;
      let waiting = ready !== undefined;
      let finished: Promise<void> | undefined;
      let applied = false;

      const apply = () => {
        if (disposed || token !== generation || waiting || applied) return;
        applied = true;
        pendingRestore = undefined;
        const decision = runWithApplicationRuntime(application, () => {
          const policy = options.policy?.();
          return typeof policy === 'function'
            ? policy({ type, url: new URL(url.href), transition: finished !== undefined })
            : policy ?? 'default';
        });
        if (decision === 'preserve') { awaitingRestoration = false; return; }

        const settings = typeof decision === 'object' ? decision : undefined;
        const top = decision === 'top' || settings?.position === 'top';
        const afterTransition = settings?.timing === 'after-transition';
        const rawDelay = settings?.delay ?? 0;
        const delay = Number.isFinite(rawDelay) ? Math.min(Math.max(rawDelay, 0), 2_147_483_647) : 0;
        let behavior = settings?.behavior;
        if ((finished !== undefined && !afterTransition && delay === 0) || (top && behavior === undefined) ||
          (behavior === 'smooth' && win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)) {
          behavior = 'instant';
        }

        const move = ({ x, y }: ScrollPosition) => {
          awaitingRestoration = false;
          smoothing = behavior === 'smooth';
          smoothMoved = false;
          if (behavior === undefined) win.scrollTo(x, y);
          else win.scrollTo({ left: x, top: y, behavior });
        };

        const restoreDestination = () => {
          if (movedWhileWaiting()) { yieldToScroll(); return; }
          waitingPosition = undefined;
          const saved = !top && (type === 'pop' || type === 'load') && activeKey !== null
            ? getPosition(activeKey) : undefined;
          if (saved !== undefined) { move(saved); return; }

          if (url.hash && url.hash !== '#' && doc !== undefined) {
            const tryHash = () => {
              if (disposed || token !== generation) return true;
              const element = findHashElement(doc, url.hash);
              if (element === null) return false;
              hashObserver?.disconnect();
              hashObserver = null;
              awaitingRestoration = false;
              smoothing = behavior === 'smooth';
              smoothMoved = false;
              element.scrollIntoView(behavior === undefined ? { block: 'start' } : { block: 'start', behavior });
              return true;
            };
            if (tryHash()) return;
            const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
            if (Observer !== undefined && doc.documentElement != null) {
              hashObserver = new Observer(() => { tryHash(); });
              hashObserver.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['id', 'name'] });
            } else {
              awaitingRestoration = false;
            }
            return;
          }

          if (top || type === 'pop') move({ x: 0, y: 0 });
          else if (type === 'push') move((page !== leavingPage ? pagePositions.get(page) : undefined) ?? { x: 0, y: 0 });
          else awaitingRestoration = false;
        };

        if ((afterTransition && finished !== undefined) || delay > 0) waitingPosition = currentPosition();
        const scheduleRestore = () => schedule(restoreDestination, token, delay);
        if (afterTransition && finished !== undefined) void finished.then(scheduleRestore, scheduleRestore);
        else if (delay > 0) scheduleRestore();
        else restoreDestination();
      };

      pendingRestore = transition => {
        finished = transition;
        if (ready !== undefined && isRenderReady(ready)) waiting = false;
        apply();
      };
      if (ready === undefined) schedule(apply, token);
      else void Promise.resolve(ready).then(() => { waiting = false; schedule(apply, token); }, () => { if (token === generation) cancelRestore(); });
    },

    connect() {
      if (disposed) throw new Error('Cannot connect a disposed scroll coordinator');
      if (connected) return () => {};
      connected = true;
      if (history !== undefined && 'scrollRestoration' in history) {
        previousScrollRestoration = history.scrollRestoration;
        if (win === undefined || doc === undefined || doc.readyState === 'complete') setScrollRestoration('manual');
        else win.addEventListener('load', onLoad, { once: true });
      }
      if (win !== undefined) {
        for (const [ev, fn, opts] of winListeners) win.addEventListener(ev, fn, opts);
      }
      doc?.addEventListener?.('visibilitychange', onVisibilityChange);

      disconnectListeners = () => {
        if (!connected) return;
        connected = false;
        cancelRestore();
        clearPendingFrame();
        if (previousScrollRestoration !== undefined) setScrollRestoration(previousScrollRestoration);
        if (win !== undefined) {
          for (const [ev, fn] of winListeners) win.removeEventListener(ev, fn);
          win.removeEventListener('load', onLoad);
        }
        doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      };
      return disconnectListeners;
    },

    dispose() {
      if (disposed) return;
      writeStorage();
      disconnectListeners?.();
      disposed = true;
      cancelRestore();
      memoryPositions.clear();
      pagePositions.clear();
      activeKey = activePage = leftPage = null;
      clearPendingFrame();
    },
  };
}
