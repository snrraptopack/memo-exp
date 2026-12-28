import { afterEach, describe, expect, it } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import {
  closest,
  closestLazy,
  compose,
  cooldown,
  debounce,
  delay,
  emit,
  emitLazy,
  flag,
  flagLazy,
  isMac,
  key,
  keyLazy,
  log,
  logLazy,
  mod,
  on,
  once,
  pipe,
  sel,
  selLazy,
  throttle,
  when,
} from '../src';

if (typeof document === 'undefined') {
  GlobalRegistrator.register();
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  document.body.replaceChildren();
});

describe('@auwla/events', () => {
  it('tags on() callbacks with Symbol.for("auwla.refAssign") and attaches synchronously', () => {
    const button = document.createElement('button');
    document.body.append(button);

    let clicks = 0;
    const attach = on('click', () => { clicks++; });
    expect((attach as unknown as Record<symbol, unknown>)[Symbol.for('auwla.refAssign')]).toBe(true);

    const dispose = attach(button);
    cleanups.push(dispose);

    button.click();
    expect(clicks).toBe(1);

    dispose();
    button.click();
    expect(clicks).toBe(1);
  });

  it('executes modifiers strictly left to right and supports capture option', () => {
    const parent = document.createElement('div');
    const child = document.createElement('button');
    parent.append(child);
    document.body.append(parent);

    const order: string[] = [];
    const m1 = (next: (e: Event) => unknown) => (e: Event) => { order.push('m1'); return next(e); };
    const m2 = (next: (e: Event) => unknown) => (e: Event) => { order.push('m2'); return next(e); };

    cleanups.push(on('click', () => { order.push('parent-capture'); }, [m1, m2], { capture: true })(parent));
    cleanups.push(on('click', () => { order.push('child-bubble'); })(child));

    child.click();
    expect(order).toEqual(['m1', 'm2', 'parent-capture', 'child-bubble']);
  });

  it('debounces trailing calls, supports leading/reactive wait, and cancels on cleanup', async () => {
    const button = document.createElement('button');
    document.body.append(button);

    let waitMs = 25;
    const seen: number[] = [];
    let seq = 0;

    const dispose = on('click', () => { seen.push(seq); }, [debounce(() => waitMs)])(button);
    cleanups.push(dispose);

    seq = 1; button.click();
    seq = 2; button.click();
    seq = 3; button.click();
    expect(seen).toEqual([]);

    await wait(45);
    expect(seen).toEqual([3]);

    // Update duration reactively and verify cleanup cancels pending timer.
    waitMs = 35;
    seq = 4; button.click();
    dispose();
    await wait(55);
    expect(seen).toEqual([3]);

    // Leading edge option runs immediately and suppresses trailing if no second click.
    const leadingSeen: number[] = [];
    let leadSeq = 0;
    const disposeLead = on('click', () => { leadingSeen.push(leadSeq); }, [debounce(25, { leading: true, trailing: false })])(button);
    cleanups.push(disposeLead);

    leadSeq = 1; button.click();
    leadSeq = 2; button.click();
    expect(leadingSeen).toEqual([1]);
    await wait(45);
    expect(leadingSeen).toEqual([1]);
  });

  it('throttles with leading and trailing execution and cancels trailing on cleanup', async () => {
    const button = document.createElement('button');
    document.body.append(button);

    const seen: number[] = [];
    let seq = 0;
    const dispose = on('click', () => { seen.push(seq); }, [throttle(30)])(button);
    cleanups.push(dispose);

    seq = 1; button.click();
    seq = 2; button.click();
    seq = 3; button.click();
    expect(seen).toEqual([1]);

    await wait(50);
    expect(seen).toEqual([1, 3]);

    // Wait past the trailing invocation's cooldown window before starting the next burst.
    await wait(35);
    seq = 4; button.click();
    seq = 5; button.click();
    dispose();
    await wait(50);
    expect(seen).toEqual([1, 3, 4]);
  });

  it('applies cooldown lock without trailing fire and unlocks after duration', async () => {
    const button = document.createElement('button');
    document.body.append(button);

    let hits = 0;
    cleanups.push(on('click', () => { hits++; }, [cooldown(30)])(button));

    button.click();
    button.click();
    button.click();
    expect(hits).toBe(1);

    await wait(50);
    expect(hits).toBe(1);

    button.click();
    expect(hits).toBe(2);
  });

  it('delays events and cancels all pending timers on unmount', async () => {
    const button = document.createElement('button');
    document.body.append(button);

    let hits = 0;
    const dispose = on('click', () => { hits++; }, [delay(25)])(button);
    cleanups.push(dispose);

    button.click();
    button.click();
    expect(hits).toBe(0);

    await wait(45);
    expect(hits).toBe(2);

    button.click();
    dispose();
    await wait(45);
    expect(hits).toBe(2);
  });

  it('runs once() in chain order and detaches listener without cancelling downstream timers', async () => {
    const input = document.createElement('input');
    document.body.append(input);

    const keys: string[] = [];
    cleanups.push(on('keydown', (e) => { keys.push(e.key); }, [key('Enter'), once()])(input));

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(keys).toEqual([]);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(keys).toEqual(['Enter']);

    // `.once.debounce(25)`: detaches DOM listener on first click, still fires debounced handler once.
    const button = document.createElement('button');
    document.body.append(button);
    let debouncedHits = 0;
    cleanups.push(on('click', () => { debouncedHits++; }, [once(), debounce(20)])(button));

    button.click();
    button.click();
    await wait(40);
    expect(debouncedHits).toBe(1);
  });

  it('routes .outside clicks on document and cleans up on disposal', () => {
    const panel = document.createElement('div');
    const inside = document.createElement('button');
    const outside = document.createElement('button');
    panel.append(inside);
    document.body.append(panel, outside);

    let closed = 0;
    const dispose = on('click', () => { closed++; }, undefined, { outside: true })(panel);
    cleanups.push(dispose);

    inside.click();
    panel.click();
    expect(closed).toBe(0);

    outside.click();
    expect(closed).toBe(1);

    dispose();
    outside.click();
    expect(closed).toBe(1);
  });

  it('always logs with log() and evaluates fresh values with logLazy()', () => {
    const button = document.createElement('button');
    document.body.append(button);

    const calls: unknown[][] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => { calls.push(args); };

    try {
      let count = 1;
      cleanups.push(on('click', undefined, [log('static', 42), logLazy((e) => ['count', count, e.type]), log()])(button));

      button.click();
      count = 2;
      button.click();

      expect(calls[0]).toEqual(['static', 42]);
      expect(calls[1]).toEqual(['count', 1, 'click']);
      expect(calls[2]![0]).toBeInstanceOf(Event);
      expect(calls[3]).toEqual(['static', 42]);
      expect(calls[4]).toEqual(['count', 2, 'click']);
    } finally {
      console.log = original;
    }
  });

  it('dispatches custom events with emit() and emitLazy()', () => {
    const parent = document.createElement('div');
    const button = document.createElement('button');
    parent.append(button);
    document.body.append(parent);

    const received: unknown[] = [];
    parent.addEventListener('picked', (event) => {
      received.push((event as CustomEvent).detail);
    });

    let item = { id: 1 };
    cleanups.push(on('click', undefined, [emit('picked', 'static'), emitLazy(() => ['picked', item.id])])(button));

    button.click();
    item = { id: 2 };
    button.click();
    expect(received).toEqual(['static', 1, 'static', 2]);
  });

  it('toggles classes with flag() across async promises, durations, and unmount cleanup', async () => {
    const button = document.createElement('button');
    document.body.append(button);

    let finish!: () => void;
    const dispose = on('click', () => new Promise<void>((resolve) => { finish = resolve; }), [flag('saving')])(button);
    cleanups.push(dispose);

    expect(button.classList.contains('saving')).toBe(false);
    button.click();
    expect(button.classList.contains('saving')).toBe(true);

    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(button.classList.contains('saving')).toBe(false);

    // Duration-based flagLazy cleans up class immediately on unmount.
    const disposeTimed = on('click', undefined, [flagLazy(() => ['flash', 50])])(button);
    cleanups.push(disposeTimed);
    button.click();
    expect(button.classList.contains('flash')).toBe(true);
    disposeTimed();
    expect(button.classList.contains('flash')).toBe(false);
  });

  it('filters targets with sel(), closest() bounded to container, when(), key(), and mod()', () => {
    const outer = document.createElement('div');
    outer.className = 'row';
    const list = document.createElement('ul');
    const item = document.createElement('li');
    item.className = 'item';
    const span = document.createElement('span');
    item.append(span);
    list.append(item);
    outer.append(list);
    document.body.append(outer);

    let selHits = 0;
    let closestHits = 0;
    let outsideContainerHits = 0;

    cleanups.push(on('click', () => { selHits++; }, [sel('span')])(list));
    cleanups.push(on('click', () => { closestHits++; }, [closest('li.item')])(list));
    // `.row` is an ancestor OUTSIDE `list`: closest() must stay bounded to `list`.
    cleanups.push(on('click', () => { outsideContainerHits++; }, [closest('.row')])(list));

    span.click();
    item.click();
    expect(selHits).toBe(1);
    expect(closestHits).toBe(2);
    expect(outsideContainerHits).toBe(0);

    // selLazy / closestLazy / keyLazy / when / mod
    let activeSelector = 'span';
    let lazyHits = 0;
    cleanups.push(on('click', () => { lazyHits++; }, [
      selLazy(() => activeSelector),
      closestLazy(() => 'li'),
      when(() => true),
    ])(list));
    span.click();
    expect(lazyHits).toBe(1);
    activeSelector = 'button';
    span.click();
    expect(lazyHits).toBe(1);

    let keyHits = 0;
    cleanups.push(on('keydown', () => { keyHits++; }, [keyLazy(() => ['k', 'j']), mod()])(list));
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }));
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, metaKey: true, bubbles: true }));
    expect(keyHits).toBe(1);
  });

  it('composes modifiers via compose() and wraps component props via pipe() with cleanup', async () => {
    const cleanupsRegistered: Array<() => void> = [];
    const seen: string[] = [];

    const reusable = compose(
      when((e) => e.type === 'select'),
      debounce(20),
    );

    const handler = pipe(
      'select',
      (e: Event) => { seen.push(e.type); },
      [reusable],
      (disposer) => cleanupsRegistered.push(disposer),
    );

    expect(cleanupsRegistered).toHaveLength(1);
    handler(new Event('ignore'));
    handler(new Event('select'));
    await wait(35);
    expect(seen).toEqual(['select']);

    handler(new Event('select'));
    cleanupsRegistered[0]!();
    await wait(35);
    expect(seen).toEqual(['select']);

    // Non-DOM payloads (component props like onSearch: (query: string) => void)
    const queries: string[] = [];
    const onSearch: (query: string) => void = pipe(
      'search',
      (query) => { queries.push(query); },
      [debounce(15)],
      (disposer) => cleanupsRegistered.push(disposer),
    );
    onSearch('a');
    onSearch('ab');
    await wait(30);
    expect(queries).toEqual(['ab']);
    cleanupsRegistered[1]!();
  });

  it('releases flag() class on synchronous throw, falls back on empty userAgentData.platform, and honors throttle(0, { leading: false })', async () => {
    // 1. flag() synchronous throw cleanup (both direct invocation and DOM dispatch)
    const button = document.createElement('button');
    document.body.appendChild(button);
    const throwingRun = flag('saving')(
      () => { throw new Error('direct sync boom'); },
      { event: 'click', element: button, off() {}, onCleanup() {} },
    );
    expect(() => throwingRun(new Event('click'))).toThrow('direct sync boom');
    expect(button.classList.contains('saving')).toBe(false);

    // 2. isMac() falls through empty userAgentData.platform to navigator.platform
    const originalNavigator = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { userAgentData: { platform: '' }, platform: 'MacIntel', userAgent: 'Mozilla/5.0' },
      });
      expect(isMac()).toBe(true);

      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { userAgentData: { platform: '' }, platform: 'Win32', userAgent: 'Mozilla/5.0' },
      });
      expect(isMac()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNavigator,
      });
    }

    // 3. throttle(0, { leading: false }) never fires synchronously on the leading edge
    let throttleCalls = 0;
    const throttleCleanups: Array<() => void> = [];
    const throttled = pipe(
      'scroll',
      () => { throttleCalls++; },
      [throttle(0, { leading: false, trailing: true })],
      (disposer) => throttleCleanups.push(disposer),
    );
    throttled(new Event('scroll'));
    throttled(new Event('scroll'));
    expect(throttleCalls).toBe(0);
    await wait(20);
    expect(throttleCalls).toBe(1);
    throttleCleanups[0]!();
  });

  it('gives a delayed event its own element as currentTarget, and leaves the event as it was', async () => {
    const outer = document.createElement('div');
    const inner = document.createElement('button');
    outer.append(inner);
    document.body.append(outer);

    const seen: unknown[] = [];
    // One event object reaches both, and both handle it later.
    cleanups.push(on('click', (event) => { seen.push(event.currentTarget); }, [debounce(5)])(outer));
    cleanups.push(on('click', (event) => { seen.push(event.currentTarget); }, [throttle(5, { leading: false })])(inner));
    cleanups.push(on('click', (event) => { seen.push(event.currentTarget); }, [delay(10), when((event) => event.currentTarget === inner)])(inner));

    const event = new Event('click', { bubbles: true });
    inner.dispatchEvent(event);
    await wait(30);
    expect(seen).toHaveLength(3);
    expect(seen.filter((element) => element === outer)).toHaveLength(1);
    expect(seen.filter((element) => element === inner)).toHaveLength(2);
    expect(Object.hasOwn(event, 'currentTarget')).toBe(false);
  });

  it('refreshes a mounted listener with the one a later render made', async () => {
    const button = document.createElement('button');
    document.body.append(button);
    const REFRESH = Symbol.for('auwla.refRefresh');

    const seen: string[] = [];
    const row = (name: string, wanted: boolean, ms: number) => on(
      'click',
      () => { seen.push(name); },
      [when(() => wanted), debounce(() => ms), emitLazy(() => ['row', name])],
    );
    button.addEventListener('row', (event) => { seen.push(`emit ${(event as CustomEvent).detail}`); });

    const mounted = row('first', false, 5) as ReturnType<typeof row> & Record<symbol, (next: unknown) => void>;
    const dispose = mounted(button);
    cleanups.push(dispose);
    button.click();
    await wait(10);
    expect(seen).toEqual([]);

    mounted[REFRESH]!(row('second', true, 5));
    button.click();
    await wait(10);
    expect(seen).toEqual(['emit second', 'second']);

    // One that mounts only after it was refreshed starts with the newest.
    dispose();
    const late = row('old', false, 5) as typeof mounted;
    late[REFRESH]!(row('new', true, 5));
    cleanups.push(late(button));
    button.click();
    await wait(10);
    expect(seen.slice(2)).toEqual(['emit new', 'new']);
  });

  it('flags several classes, and hands on a rejection the handler did not catch', async () => {
    const button = document.createElement('button');
    button.className = 'btn';
    document.body.append(button);

    let fail!: (error: Error) => void;
    const chain = flag('busy opacity-50')(
      () => new Promise((_, reject) => { fail = reject; }),
      { event: 'click', element: button, off() {}, onCleanup() {} },
    );
    const result = chain(new Event('click')) as Promise<unknown>;
    expect(button.className).toBe('btn busy opacity-50');
    fail(new Error('offline'));
    await expect(result).rejects.toThrow('offline');
    expect(button.className).toBe('btn');
  });
});
