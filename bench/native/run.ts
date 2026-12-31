/**
 * How smooth an Auwla app is on a real Android phone: opening it, opening pages, going back, and scrolling long lists.
 *
 *     bun bench/native/run.ts                       build, install, measure everything
 *     bun bench/native/run.ts --no-build            measure the app that is on the phone
 *     bun bench/native/run.ts --only open,scroll    some of it: start, open, film, scroll, send
 *     bun bench/native/run.ts --save before         keep the numbers in results/before.json
 *     bun bench/native/run.ts --against before      show them beside those
 *     bun bench/native/run.ts --device <serial>     one of several phones
 *     bun bench/native/run.ts --only film --page mixed-200 --from 150 --step 25
 *                                                   the pictures of a film closer together, from so long after the press
 *
 * The times come from the phone's compositor (`dumpsys SurfaceFlinger --latency`): when each frame of the app reached the
 * screen. A small square on the page turns all the time, so that a frame is due at every tick. **A gap between two frames is
 * a moment in which the whole screen stood still**, whatever the reason: script, layout, pictures or drawing.
 *
 * That says nothing of a page that opens blank. So `film` opens each page once more and looks at the pictures (`film.ts`): how
 * long until it looks as it stays, and how long it was empty. It keeps some of them side by side in `results/`.
 *
 * It presses only while the app is in front, and stops when the person takes the phone.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPENED } from './app/server/made-up.ts';
import { androidSdk, APP, buildApp, PACKAGE, PORT } from './build.ts';
import { Film, shownAfter, strip, type Shown } from './film.ts';

const { argv } = process;
const has = (name: string): boolean => argv.includes(`--${name}`);
const value = (name: string): string | undefined => (has(name) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);

const ADB = join(androidSdk(), 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const DEVICE = value('device');
const TIMES = Number(value('times') ?? 3);
const RESULTS = join(import.meta.dirname, 'results');
const ONLY = value('only')?.split(',');

/** A frame that comes this long after the one before it is late: a phone of 60 pictures a second has missed one, one of 90 two. */
const LATE = 25;

/** What one press or a run of swipes looked like. Times in milliseconds. */
interface Measured {
  /** The longest time the screen stood still. */
  readonly worst: number;
  /** All the time it stood still, beyond what a frame takes. */
  readonly still: number;
  readonly late: number;
  readonly frames: number;
  /** Half of the frames came within this time, and 99 of 100 within that. */
  readonly half: number;
  readonly most: number;
  /** Only for a press: how long until the screen moved on. */
  readonly answer?: number;
}

class Stopped extends Error {}

function adb(...args: string[]): string {
  const done = spawnSync(ADB, [...(DEVICE === undefined ? [] : ['-s', DEVICE]), ...args], { encoding: 'utf8', maxBuffer: 64e6 });
  if (done.status !== 0 && args[0] !== 'shell') {
    throw new Error(`adb ${args.join(' ')}: ${done.stderr}`);
  }
  return done.stdout.replaceAll('\r', '');
}

const shell = (command: string): string => adb('shell', command);
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** For a command that takes long, while the frames are read. */
function shellBeside(command: string): Promise<void> {
  return new Promise((done) => {
    spawn(ADB, [...(DEVICE === undefined ? [] : ['-s', DEVICE]), 'shell', command], { stdio: 'ignore' }).on('exit', () => done());
  });
}

function checkInFront(): void {
  // One line for each screen, as a phone may show another app on a second one.
  const focused = shell('dumpsys window | grep mCurrentFocus').split('\n').filter((line) => line.includes('Window{'));
  if (focused.length === 0 || focused.some((line) => !line.includes(PACKAGE))) {
    throw new Stopped('The app is not in front any more, so nothing more was pressed.');
  }
}

/** The app's surface: it has another number each time the app starts. */
function layer(): string {
  const layers = shell('dumpsys SurfaceFlinger --list').split('\n').filter((name) => name.startsWith(`${PACKAGE}/`));
  if (layers.length === 0) {
    throw new Error('The app has no surface on the screen.');
  }
  return layers.at(-1)!;
}

/** Keeps what the compositor has of the app's frames, which is the last 128, while something goes on. */
class Frames {
  private readonly shown = new Set<number>();
  private readonly reader: ChildProcess;
  private text = '';

  constructor() {
    this.reader = spawn(ADB, [...(DEVICE === undefined ? [] : ['-s', DEVICE]), 'shell', `while :; do dumpsys SurfaceFlinger --latency '${layer()}'; sleep 0.6; done`]);
    this.reader.stdout!.on('data', (data: Buffer) => {
      this.text += data.toString();
    });
  }

  /** When each frame was shown, in milliseconds since the phone started. */
  async stop(): Promise<number[]> {
    await wait(800);
    this.reader.kill();
    for (const line of this.text.split('\n')) {
      const shown = Number(line.trim().split('\t')[1]);
      // One that is still on its way has the largest number there is.
      if (shown > 0 && shown < 9e18) {
        this.shown.add(shown / 1e6);
      }
    }
    return [...this.shown].sort((one, other) => one - other);
  }
}

/** When the app logged each of its marks, in milliseconds since the phone started. */
function marks(name: string): number[] {
  return adb('logcat', '-d', '-v', 'monotonic', '-v', 'usec').split('\n')
    .filter((line) => line.includes(`BENCH ${name}`))
    .map((line) => Number(line.trim().split(/\s+/)[0]) * 1000);
}

function measure(frames: readonly number[], from: number, to: number, isPress: boolean): Measured {
  const within = frames.filter((at) => at >= from && at <= to);
  // Until the first frame after a press, the screen stood still as well, and so it does where none comes before the end.
  const times = isPress ? [from, ...within, to] : within;
  const gaps = times.slice(1).map((at, index) => at - times[index]!);
  const sorted = [...gaps].sort((one, other) => one - other);
  const late = gaps.filter((gap) => gap > LATE);
  const at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? Number.NaN;
  const answer = isPress ? answerOf(gaps) : undefined;
  return {
    worst: at(1), still: late.reduce((sum, gap) => sum + gap - 1000 / 60, 0), late: late.length, frames: gaps.length, half: at(0.5), most: at(0.99),
    ...(answer === undefined ? {} : { answer }),
  };
}

/** How long until the screen had caught up with the press: the end of the last late frame that began within its first tenth of a second. */
function answerOf(gaps: readonly number[]): number {
  let at = 0;
  let answer = gaps[0] ?? Number.NaN;
  for (const gap of gaps) {
    if (at > 100) {
      break;
    }
    at += gap;
    if (gap > LATE) {
      answer = at;
    }
  }
  return answer;
}

/** The middle one of several runs, by the longest stop. */
function middle(runs: readonly Measured[]): Measured {
  return [...runs].sort((one, other) => one.worst - other.worst)[Math.floor(runs.length / 2)]!;
}

const results: Record<string, Measured | Shown | number> = {};
const density = Number(shell('wm density').match(/(\d+)\s*$/)?.[1] ?? 160) / 160;
const [width, height] = shell('wm size').match(/(\d+)x(\d+)\s*$/)!.slice(1).map(Number) as [number, number];
/** Where the page begins and ends, between the phone's own bars. */
const [top, end] = (shell('dumpsys window displays').match(/mAppBounds=Rect\(0, (\d+) - \d+, (\d+)\)/)?.slice(1).map(Number) ?? [24 * density, height]) as [number, number];

/** Press at so many CSS pixels from the left and from the top of the page. */
function press(x: number, y: number): void {
  checkInFront();
  shell(`input tap ${Math.round(x * density)} ${Math.round(top + y * density)}`);
}

/** How long nobody has to have touched the phone before the app is opened over what they do. */
const ALONE = 90_000;

function checkAlone(): void {
  const ago = Number(shell('dumpsys power').match(/lastUserActivityTime=\d+ \((\d+) ms ago/)?.[1] ?? Number.POSITIVE_INFINITY);
  if (ago < ALONE && !has('now') && !shell('dumpsys window | grep mCurrentFocus').includes(PACKAGE)) {
    throw new Stopped(`Somebody used the phone ${Math.round(ago / 1000)} seconds ago, so the app was not opened. Use --now if that was you.`);
  }
}

async function start(): Promise<number> {
  checkAlone();
  shell(`am force-stop ${PACKAGE}`);
  adb('logcat', '-c');
  shell(`am start -n ${PACKAGE}/dev.auwla.host.MainActivity`);
  await wait(4500);
  checkInFront();
  const begun = adb('logcat', '-d', '-v', 'monotonic', '-v', 'usec').split('\n').find((line) => line.includes('START u0') && line.includes(PACKAGE));
  return (marks('ready')[0] ?? Number.NaN) - Number(begun?.trim().split(/\s+/)[0]) * 1000;
}

/** Watch what the press sets off that `act` makes. */
async function watch(act: () => void, forMs: number): Promise<Measured> {
  const before = marks('press').length;
  const frames = new Frames();
  await wait(300);
  act();
  await wait(forMs);
  const shown = await frames.stop();
  const after = marks('press');
  if (after.length === before) {
    // The app is still busy with what came before.
    return { worst: Number.POSITIVE_INFINITY, still: forMs, late: 1, frames: 1, half: Number.NaN, most: Number.NaN };
  }
  return measure(shown, after.at(-1)!, after.at(-1)! + forMs - 100, true);
}

/** Where to press for each page. */
const pages = [
  ...OPENED.map((id, index) => ({ name: `chat ${id}`, x: 200, y: 64 + 76 * index + 38 })),
  { name: 'feed 1000', x: width / density - 100, y: 32 },
  { name: 'people 5000', x: width / density - 40, y: 32 },
].filter(({ name }) => value('page') === undefined || name.includes(value('page')!));

/** How much this PC's clock is ahead of the phone's log, in milliseconds: the line that was written quickest says it best. */
function clockAhead(): number {
  const before = marks('clock').length;
  const written = Array.from({ length: 8 }, () => {
    const asked = performance.now();
    shell('log -t bench BENCH clock');
    return { asked, took: performance.now() - asked };
  });
  const at = marks('clock').slice(before);
  const best = written.reduce((one, other, index) => (other.took < written[one]!.took ? index : one), 0);
  return written[best]!.asked + written[best]!.took / 2 - at[best]!;
}

async function filming(): Promise<void> {
  mkdirSync(RESULTS, { recursive: true });
  for (const { name, x, y } of pages) {
    await start();
    const ahead = clockAhead();
    for (const which of ['', ', again']) {
      const film = new Film(ADB, DEVICE === undefined ? [] : ['-s', DEVICE]);
      await wait(900);
      press(x, y);
      await wait(2300);
      film.stop();
      const pressed = marks('press').at(-1)! + ahead;
      report(`film ${name}${which}`, shownAfter(film.pictures, pressed));
      writeFileSync(join(RESULTS, `film-${`${name}${which}`.replaceAll(/[^a-z0-9]+/gi, '-')}.png`), strip(film.pictures, pressed + Number(value("from") ?? 0), Number(value("step") ?? 100), 14));
      press(30, 32);
      await wait(1800);
    }
  }
}

async function opening(): Promise<void> {
  for (const { name, x, y } of pages) {
    const [first, again, back]: Measured[][] = [[], [], []];
    for (let time = 0; time < TIMES; time += 1) {
      await start();
      first!.push(await watch(() => press(x, y), 2000));
      back!.push(await watch(() => press(30, 32), 1200));
      again!.push(await watch(() => press(x, y), 1500));
    }
    report(`open ${name}`, middle(first!));
    report(`open ${name}, again`, middle(again!));
    report(`back from ${name}`, middle(back!));
  }
}

async function scrolling(): Promise<void> {
  const lists = [
    { name: 'chats 300', up: false },
    { name: 'chat mixed-2000', up: true, x: 200, y: 64 + 76 * 5 + 38 },
    { name: 'chat text-200', up: true, x: 200, y: 64 + 76 * 3 + 38 },
    { name: 'feed 1000', up: false, x: width / density - 100, y: 32 },
    { name: 'people 5000', up: false, x: width / density - 40, y: 32 },
  ];
  for (const { name, up, x, y } of lists) {
    await start();
    if (x !== undefined) {
      press(x, y!);
      await wait(2500);
    }
    checkInFront();
    const [near, far] = [Math.round(height * 0.75), Math.round(height * 0.3)];
    const swipe = (toEnd: boolean): string => `input swipe ${width / 2} ${toEnd ? near : far} ${width / 2} ${toEnd ? far : near} 110`;
    const frames = new Frames();
    await wait(300);
    // Six throws on, and three back over what is there.
    await shellBeside([...Array<string>(6).fill(swipe(!up)), ...Array<string>(3).fill(swipe(up))].join('; sleep 0.7; '));
    if (has('look')) {
      await look(`${name}-end`);
    }
    await wait(700);
    const shown = await frames.stop();
    checkInFront();
    report(`scroll ${name}`, measure(shown, shown[0]! + 300, shown.at(-1)! - 700, false));
  }
}

/** What there is to see right now, for checking that a list scrolled fast shows its rows. */
async function look(name: string): Promise<void> {
  mkdirSync(RESULTS, { recursive: true });
  const picture = spawnSync(ADB, [...(DEVICE === undefined ? [] : ['-s', DEVICE]), 'exec-out', 'screencap', '-p'], { maxBuffer: 64e6 });
  writeFileSync(join(RESULTS, `${name.replaceAll(/[^a-z0-9]+/gi, '-')}.png`), picture.stdout);
}

/** Six messages sent one after the other in a chat that has 200. */
async function sending(): Promise<void> {
  await start();
  press(200, 64 + 76 * 4 + 38);
  await wait(2500);
  const runs: Measured[] = [];
  for (let time = 0; time < 6; time += 1) {
    runs.push(await watch(() => press(width / density - 40, (end - top) / density - 32), 900));
  }
  report('send in mixed-200', middle(runs));
}

function report(name: string, measured: Measured | Shown | number): void {
  results[name] = measured;
  console.log(line(name, measured));
}

function line(name: string, measured: Measured | Shown | number): string {
  const against = before?.[name];
  const beside = (now: number, then: number | undefined): string => (then === undefined ? `${Math.round(now)}` : `${Math.round(then)} → ${Math.round(now)}`);
  if (typeof measured === 'number') {
    return `| ${name} | ${beside(measured, against as number | undefined)} | | | |`;
  }
  if ('whole' in measured) {
    const then = against as Shown | undefined;
    return `| ${name} | whole after ${beside(measured.whole, then?.whole)} | blank for ${beside(measured.blank, then?.blank)} | | |`;
  }
  const then = against as Measured | undefined;
  return `| ${name} | ${measured.answer === undefined ? '' : beside(measured.answer, then?.answer)} | ${beside(measured.worst, then?.worst)} | ${beside(measured.still, then?.still)} | `
    + `${beside((100 * measured.late) / measured.frames, then === undefined ? undefined : (100 * then.late) / then.frames)} % of ${measured.frames} |`;
}

const saved = value('against');
const before: typeof results | undefined = saved === undefined ? undefined : JSON.parse(readFileSync(join(RESULTS, `${saved}.json`), 'utf8')).results as typeof results;

if (!has('no-build')) {
  adb('install', '-r', await buildApp(value('universal')));
}
if (!existsSync(join(APP, 'dist', 'server.js'))) {
  throw new Error('The app has no server yet: run without --no-build once.');
}
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
const server = spawn(process.execPath, [join('dist', 'server.js')], { cwd: APP, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await wait(1500);

const parts: Record<string, () => Promise<void>> = {
  async start() {
    const times: number[] = [];
    for (let time = 0; time < TIMES + 1; time += 1) {
      times.push(await start());
    }
    // The first fills what is saved.
    report('start, until 300 chats show', times.slice(1).sort((one, other) => one - other)[Math.floor(TIMES / 2)]!);
  },
  open: opening,
  film: filming,
  scroll: scrolling,
  send: sending,
};

try {
  console.log('| | Answer, ms | Longest stop, ms | Stood still in all, ms | Late frames |\n| --- | --- | --- | --- | --- |');
  for (const [name, part] of Object.entries(parts)) {
    if (ONLY === undefined || ONLY.includes(name)) {
      await part();
    }
  }
  report('memory, MB', Number(shell(`dumpsys meminfo ${PACKAGE} | grep -m1 "TOTAL PSS"`).match(/\d+/)?.[0]) / 1024);
} catch (error) {
  if (!(error instanceof Stopped)) {
    throw error;
  }
  console.log(`\n${error.message}`);
} finally {
  server.kill();
  const name = value('save');
  if (name !== undefined) {
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(join(RESULTS, `${name}.json`), `${JSON.stringify({ phone: shell('getprop ro.product.model').trim(), at: new Date().toISOString(), results }, null, 2)}\n`);
  }
}
process.exit(0);
