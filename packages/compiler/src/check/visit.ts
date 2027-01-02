/** Opens one page as somebody with a phone does, and once more to see which of its code runs. */
import type { Browser, Tab } from './browser';
import { readPage, watchPage, type PageFacts } from './in-page';

/** Lighthouse's phone. */
const PHONE = { width: 412, height: 823, deviceScaleFactor: 1.75, mobile: true };
const PHONE_NAME = 'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';

/** A page is finished when it asked for nothing and worked at nothing for this long. */
const QUIET_MS = 1000;
/** A page that has all its files and still works is no longer loading: it plays a film, for example. */
const WORKS_ON_MS = 5000;
/** And it is not waited for any longer than this. */
const LONGEST_MS = 20_000;

/** A mistake the browser reported: an exception, `console.error`, a file that did not come. */
export interface Problem {
  readonly kind: 'error' | 'request';
  readonly text: string;
}

/** A control or a picture that a screen reader has no words for. */
export interface Unnamed {
  /** `button`, `link`, `image`, `textbox`… */
  readonly role: string;
  readonly name: string;
}

/** The time spent in one function, in the slowed browser. */
export interface ScriptTime {
  /** The file and the place in it where a function starts: a built file, `assets/index-4f2a.js`. */
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly ms: number;
}

export interface Visit extends PageFacts {
  readonly problems: readonly Problem[];
  readonly unnamed: readonly Unnamed[];
}

/** One built file, and which of its characters ran. */
export interface UsedCode {
  readonly file: string;
  readonly code: string;
  /** 1 for each character that ran, 0 for the others. */
  readonly used: Uint8Array;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The path of a file of the app; `null` for one from elsewhere. */
function fileOf(url: string, origin: string): string | null {
  return url.startsWith(`${origin}/`) ? decodeURIComponent(url.slice(origin.length + 1).split('?')[0]!) : null;
}

/** Notes what the page is still waiting for. What stays open on purpose, a stream or a socket, is not waited for. */
function followRequests(tab: Tab): { quietFor(): number } {
  const open = new Set<string>();
  let last = Date.now();
  const end = ({ requestId }: { requestId: string }) => {
    if (open.delete(requestId)) last = Date.now();
  };

  tab.on('Network.requestWillBeSent', ({ requestId }) => {
    open.add(requestId);
    last = Date.now();
  });
  tab.on('Network.responseReceived', ({ requestId, response }) => {
    if (/event-stream|ndjson/.test(response.mimeType) || /\/_aw\/live/.test(response.url)) end({ requestId });
  });
  tab.on('Network.loadingFinished', end);
  tab.on('Network.loadingFailed', end);

  return { quietFor: () => open.size > 0 ? 0 : Date.now() - last };
}

/** Goes to `url`, and waits until the page rests. */
async function goTo(tab: Tab, url: string): Promise<void> {
  const requests = followRequests(tab);
  const loaded = new Promise<void>((resolve) => tab.on('Page.loadEventFired', () => resolve()));
  const started = Date.now();
  const { errorText } = await tab.send('Page.navigate', { url });
  if (errorText !== undefined) throw new Error(`The page did not open: ${errorText}`);
  await Promise.race([loaded, pause(LONGEST_MS)]);

  while (Date.now() - started < LONGEST_MS) {
    const restsFor = await tab.evaluate<number>(`(() => {
      const last = window.__auwlaCheck?.longTasks.at(-1);
      return last === undefined ? 1e9 : performance.now() - last.at - last.ms;
    })()`).catch(() => 0);
    const noRequestFor = requests.quietFor();
    const quiet = Math.min(noRequestFor, restsFor);
    if (quiet >= QUIET_MS || noRequestFor >= WORKS_ON_MS) return;
    await pause(Math.max(50, QUIET_MS - quiet));
  }
}

function followProblems(tab: Tab, origin: string): Problem[] {
  const problems: Problem[] = [];
  const addresses = new Map<string, string>();
  // The line's own address means nothing to the app's author.
  const inApp = (url: string) => url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
  const note = (kind: Problem['kind'], text: string) => {
    if (!problems.some((problem) => problem.text === text)) problems.push({ kind, text });
  };

  tab.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    note('error', exceptionDetails.exception?.description?.split('\n')[0] ?? exceptionDetails.text);
  });
  tab.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type !== 'error') return;
    note('error', args.map((arg: any) => String(arg.value ?? arg.description ?? arg.type).split('\n')[0]).join(' ').slice(0, 300));
  });
  tab.on('Network.requestWillBeSent', ({ requestId, request }) => addresses.set(requestId, inApp(request.url)));
  tab.on('Network.responseReceived', ({ response }) => {
    if (response.status >= 400) note('request', `${inApp(response.url)} answers ${response.status}`);
  });
  tab.on('Network.loadingFailed', ({ requestId, canceled, errorText, type }) => {
    if (canceled || errorText === 'net::ERR_ABORTED') return;
    note('request', `${addresses.get(requestId) ?? `a ${String(type).toLowerCase()}`}: ${errorText}`);
  });
  return problems;
}

/** Roles that somebody must be able to tell apart by name. */
const NEEDS_NAME = new Set(['button', 'link', 'image', 'img', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'menuitem', 'tab']);

/** What the browser tells a screen reader, and where it has nothing to tell. */
async function readUnnamed(tab: Tab): Promise<Unnamed[]> {
  const { nodes } = await tab.send('Accessibility.getFullAXTree');
  const unnamed: Unnamed[] = [];

  for (const node of nodes) {
    const role = String(node.role?.value ?? '').toLowerCase();
    if (node.ignored || !NEEDS_NAME.has(role) || String(node.name?.value ?? '').trim() !== '' || node.backendDOMNodeId === undefined) continue;
    const { object } = await tab.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId }).catch(() => ({ object: undefined }));
    if (object?.objectId === undefined) continue;
    const { result } = await tab.send('Runtime.callFunctionOn', {
      objectId: object.objectId, returnByValue: true,
      // A drawing is only a picture to a screen reader where its author says so.
      functionDeclaration: `function () {
        const isDrawing = this.nodeType === 1 && this.closest('svg') !== null && !this.hasAttribute('role');
        return isDrawing ? null : window.__auwlaName(this);
      }`,
    });
    if (result.value !== null) unnamed.push({ role, name: String(result.value) });
  }

  return unnamed;
}

/** What a page does later than this after its first text is its use, and no longer its start. */
const START_MS = 5000;

/** The long work of a page's start, which is what Lighthouse counts. */
export function longWorkAtStart({ firstPaint, longTasks }: Pick<PageFacts, 'firstPaint' | 'longTasks'>): PageFacts['longTasks'] {
  const from = firstPaint ?? 0;
  return longTasks.filter(({ at }) => at >= from && at <= from + START_MS);
}

/**
 * Adds up a sampled profile by function, for the time of `tasks` only. `opened`: when the page was opened, on the
 * profile's clock, in milliseconds.
 */
function workIn(profile: any, origin: string, opened: number, tasks: PageFacts['longTasks']): ScriptTime[] {
  const nodes = new Map<number, any>(profile.nodes.map((node: any) => [node.id, node]));
  const times = new Map<string, ScriptTime & { ms: number }>();
  let now = profile.startTime / 1000 - opened;

  profile.samples.forEach((id: number, index: number) => {
    now += profile.timeDeltas[index] / 1000;
    if (!tasks.some(({ at, ms }) => now >= at && now <= at + ms)) return;
    const { url, lineNumber: line, columnNumber: column } = nodes.get(id).callFrame;
    const file = fileOf(url, origin);
    if (file === null) return;
    const key = `${file}:${line}:${column}`;
    const time = times.get(key) ?? { file, line, column, ms: 0 };
    time.ms += Math.max(0, profile.timeDeltas[index]) / 1000;
    times.set(key, time);
  });

  return [...times.values()].sort((one, other) => other.ms - one.ms);
}

async function phoneTab(browser: Browser): Promise<Tab> {
  const tab = await browser.openTab();
  await Promise.all([
    tab.send('Page.enable'), tab.send('Runtime.enable'), tab.send('Network.enable'),
    tab.send('Emulation.setDeviceMetricsOverride', PHONE),
    tab.send('Emulation.setTouchEmulationEnabled', { enabled: true }),
    tab.send('Network.setUserAgentOverride', { userAgent: PHONE_NAME }),
    // Each visit is a first one.
    tab.send('Network.clearBrowserCache'),
    tab.send('Network.setCacheDisabled', { cacheDisabled: false }),
  ]);
  return tab;
}

/** Goes to the page with a phone's speed, and reads it at full speed once it rests. */
async function goAsPhone(tab: Tab, url: string, slower: number): Promise<PageFacts> {
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${watchPage})()` });
  // A browser cannot be made faster than it is.
  await tab.send('Emulation.setCPUThrottlingRate', { rate: Math.max(1, slower) });
  await goTo(tab, url);
  await tab.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  return tab.evaluate<PageFacts>(`(${readPage})()`);
}

/**
 * Opens the page on a phone. `origin` is the phone's line (`phone-line.ts`); `slower`: how many times slower than this
 * computer the phone is.
 */
export async function visitOnPhone(browser: Browser, origin: string, path: string, slower: number): Promise<Visit> {
  const tab = await phoneTab(browser);

  try {
    const problems = followProblems(tab, origin);
    const facts = await goAsPhone(tab, origin + path, slower);
    return { ...facts, problems, unnamed: await readUnnamed(tab) };
  } finally {
    await tab.close();
  }
}

/** Opens the page as `visitOnPhone` does, and says which functions its long work was in. Watching that takes time too. */
export async function visitForWork(browser: Browser, origin: string, path: string, slower: number): Promise<ScriptTime[]> {
  const tab = await phoneTab(browser);

  try {
    await tab.send('Performance.enable');
    await tab.send('Profiler.enable');
    await tab.send('Profiler.setSamplingInterval', { interval: 1000 });
    await tab.send('Profiler.start');
    const facts = await goAsPhone(tab, origin + path, slower);
    const { profile } = await tab.send('Profiler.stop');
    const { metrics } = await tab.send('Performance.getMetrics');
    const opened = metrics.find(({ name }: { name: string }) => name === 'NavigationStart').value * 1000;
    return workIn(profile, origin, opened, longWorkAtStart(facts));
  } finally {
    await tab.close();
  }
}

/** Opens the page at full speed, and says which characters of the app's files ran. */
export async function visitForCode(browser: Browser, origin: string, path: string): Promise<UsedCode[]> {
  const tab = await phoneTab(browser);

  try {
    await tab.send('Debugger.enable');
    await tab.send('Profiler.enable');
    await tab.send('Profiler.startPreciseCoverage', { callCount: false, detailed: true });
    await goTo(tab, origin + path);
    const { result } = await tab.send('Profiler.takePreciseCoverage');
    const files: UsedCode[] = [];

    for (const { scriptId, url, functions } of result) {
      const file = fileOf(url, origin);
      if (file === null || !/\.m?js$/.test(file)) continue;
      const { scriptSource: code } = await tab.send('Debugger.getScriptSource', { scriptId });
      const used = new Uint8Array(code.length).fill(1);
      // A range inside another one says more of its own part.
      const ranges = functions.flatMap((fn: any) => fn.ranges)
        .sort((one: any, other: any) => one.startOffset - other.startOffset || other.endOffset - one.endOffset);
      for (const { startOffset, endOffset, count } of ranges) used.fill(count > 0 ? 1 : 0, startOffset, endOffset);
      files.push({ file, code, used });
    }

    return files;
  } finally {
    await tab.close();
  }
}
