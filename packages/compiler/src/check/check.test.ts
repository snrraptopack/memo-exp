/** The parts of `auwla check` that need no browser. `packages/vite/tests/check.test.ts` runs the whole command. */
import { expect, it } from 'bun:test';
import { X509Certificate } from 'node:crypto';
import { resolve } from 'node:path';
import { BuiltCode } from './built-code';
import { localCertificate } from './certificate';
import { findingsOf, movedTogether, together, type CheckedPage } from './findings';
import { belongsTo } from './index';
import { formatCheck } from './print';
import { pointsFor, scoreOf } from './score';
import { longWorkAtStart, type Visit } from './visit';

it('gives the points that Lighthouse gives', () => {
  // By definition of its curves: 90 points at the good value, and 50 at the middle one.
  expect(pointsFor('largestPaint', 2500)).toBeCloseTo(0.9, 4);
  expect(pointsFor('largestPaint', 4000)).toBeCloseTo(0.5, 4);
  expect(pointsFor('moved', 0)).toBe(1);
  expect(pointsFor('blocked', 60_000)).toBeLessThan(0.01);
  expect(scoreOf({ firstPaint: 900, largestPaint: 900, blocked: 0, moved: 0 })).toBe(100);
  expect(scoreOf({ firstPaint: 3000, largestPaint: 4000, blocked: 600, moved: 0.25 })).toBe(50);
});

it('writes a certificate for localhost that is valid now and matches its key', () => {
  const { cert, key } = localCertificate();
  const certificate = new X509Certificate(cert);
  expect(certificate.subject).toBe('CN=localhost');
  expect(certificate.verify(certificate.publicKey)).toBe(true);
  expect(new Date(certificate.validFrom).getTime()).toBeLessThan(Date.now());
  expect(new Date(certificate.validTo).getTime()).toBeGreaterThan(Date.now());
  expect(key).toContain('BEGIN PRIVATE KEY');
});

it('counts movements as Chrome does: the worst burst', () => {
  const shift = (at: number, value: number) => ({ at, value, parts: [] });
  expect(movedTogether([])).toBe(0);
  expect(movedTogether([shift(100, 0.1), shift(900, 0.1), shift(3000, 0.15)])).toBeCloseTo(0.2);
  // A burst is five seconds long at most.
  expect(movedTogether(Array.from({ length: 12 }, (_, index) => shift(index * 900, 0.1)))).toBeCloseTo(0.6);
});

it('knows which route an address is of', () => {
  expect(belongsTo('/posts/12?sort=new', '/posts/:id')).toBe(true);
  expect(belongsTo('/posts', '/posts/:id')).toBe(false);
  expect(belongsTo('/posts/12/edit', '/posts/:id')).toBe(false);
  expect(belongsTo('/docs/a/b', '/docs/*')).toBe(true);
  expect(belongsTo('/', '/')).toBe(true);
});

it('names whose code did not run, and whose took the time', () => {
  // One line: eight characters of the app's file, then eight of a package's, as `AAAA` and `QCAA` map them.
  const root = resolve(import.meta.dir, '../../../..', 'website');
  const map = JSON.stringify({ sources: ['../../../src/App.auwla', '../../../../packages/runtime/src/index.ts'], mappings: 'AAAA,QCAA' });
  const code = new BuiltCode(root, [{ file: 'assets/a.js', folder: resolve(root, 'dist/client/assets'), map }]);

  const used = new Uint8Array(16).fill(1).fill(0, 4, 8);
  const shares = code.unusedByOwner([{ file: 'assets/a.js', code: 'aaaabbbbccccdddd', used }]);
  expect(shares.map(({ name, isApp }) => [name, isApp])).toEqual([['src/App.auwla', true], ['@auwla/runtime', false]]);
  expect(shares[0]!.unused / shares[0]!.sent).toBeCloseTo(0.5);
  expect(shares[1]!.unused).toBe(0);

  const times = code.timeByOwner([
    { file: 'assets/a.js', line: 0, column: 9, ms: 30 }, { file: 'assets/a.js', line: 0, column: 2, ms: 5 },
    { file: 'assets/unknown.js', line: 0, column: 0, ms: 1 },
  ]);
  expect(times.map(({ name, ms }) => [name, ms])).toEqual([['@auwla/runtime', 30], ['src/App.auwla', 5], ['(the build tool)', 1]]);
});

const good: Visit = {
  path: '/', firstPaint: 900, largest: { at: 900, name: '<h1> "Notes"', picture: null, lazy: false }, shifts: [], fonts: [], longTasks: [], rebuilt: [],
  pictures: [], language: 'en', title: 'Notes', description: 'A place for notes', hasViewport: true, headings: 1, faint: [], links: [],
  problems: [], unnamed: [],
};
const pageWith = (visit: Partial<Visit>, more: Partial<CheckedPage> = {}): CheckedPage => ({
  path: '/', visit: { ...good, ...visit }, speed: { firstPaint: 900, largestPaint: 900, blocked: 0, moved: 0 }, score: 100, onSlowComputer: false, serverMs: 5,
  answered: [], time: [], code: [], ...more,
});
const titles = (page: CheckedPage) => findingsOf(page).map(({ title }) => title);

it('finds nothing on a good page', () => {
  expect(titles(pageWith({}))).toEqual([]);
  // What the framework brings and does not use is no work of the app's author.
  expect(titles(pageWith({}, { code: [{ name: '@auwla/runtime', isApp: false, unused: 90_000, sent: 99_000 }] }))).toEqual([]);
});

it('counts the long work of the start, and not what a page does later', () => {
  const visit = { firstPaint: 1000, longTasks: [{ at: 200, ms: 90 }, { at: 1100, ms: 80 }, { at: 9000, ms: 200 }] };
  expect(longWorkAtStart(visit)).toEqual([{ at: 1100, ms: 80 }]);
});

it('says what to fix, and where', () => {
  const movedWith = (fonts: Visit['fonts']) => findingsOf(pageWith({
    shifts: [{ at: 1200, value: 0.2, parts: [{ name: '<p> "Hello"', from: '0,40 (300 × 20)', to: '0,240 (300 × 20)' }] }], fonts,
    pictures: [{ name: '<img src="/a.png">', source: 'https://localhost/a.png', hasSize: false, width: 300, shown: 300 }],
  }, { speed: { firstPaint: 900, largestPaint: 900, blocked: 0, moved: 0.2 } }));
  const moved = movedWith([{ at: 300, families: ['Early'] }]);
  expect(moved).toHaveLength(1);
  expect(moved[0]!.details).toEqual(['after 1.2 s: <p> "Hello" went from 0,40 (300 × 20) to 0,240 (300 × 20)']);
  expect(moved[0]!.advice).toContain('<img src="/a.png">');
  expect(moved[0]!.advice).not.toContain('Early');
  // A font that came in that moment is the reason, and no picture.
  const byFont = movedWith([{ at: 1190, families: ['Manrope'] }])[0]!.advice;
  expect(byFont).toContain('The font Manrope arrived just then');
  expect(byFont).not.toContain('<img');

  const busy = findingsOf(pageWith({ longTasks: [{ at: 950, ms: 350 }] }, {
    speed: { firstPaint: 900, largestPaint: 900, blocked: 300, moved: 0 },
    time: [{ name: 'src/chart.ts', isApp: true, ms: 70 }, { name: '@auwla/runtime', isApp: false, ms: 20 }, { name: '@auwla/router', isApp: false, ms: 8 }, { name: 'src/App.auwla', isApp: true, ms: 2 }],
  }));
  expect(busy[0]!.details).toEqual([
    '300 ms on a phone, in 1 long piece of work', '70 % of the JavaScript\'s time in src/chart.ts',
    '28 % of the JavaScript\'s time in Auwla itself, which builds and connects what the page shows',
  ]);

  const question = { method: 'GET', path: '/_fn/notes/getNotes', use: 'empty', status: 200, type: 'application/json', bytes: 10 };
  expect(titles(pageWith({}, { answered: [question, question] }))).toEqual(['The page asked its server for the same thing more than once']);
  expect(titles(pageWith({ unnamed: [{ role: 'button', name: '<button>' }], description: '', headings: 2 }))).toEqual([
    'A button has no name for people who cannot see it', 'The page does not describe itself', 'The page has 2 main headings',
  ]);
});

it('tells of a thing on several pages once, the broken first', () => {
  const unnamed = { unnamed: [{ role: 'link', name: '<a class="logo">' }] };
  const pages = [pageWith(unnamed), pageWith({ ...unnamed, problems: [{ kind: 'error', text: 'x is not defined' }] }, { path: '/about' })];
  const findings = together(pages.map((page) => ({ path: page.path, findings: findingsOf(page) })));
  expect(findings.map(({ title, pages: on }) => [title, on])).toEqual([
    ['The page reported a mistake: x is not defined', ['/about']],
    ['A link has no name for people who cannot see it', ['/', '/about']],
  ]);

  // The same mistake in other places: one thing to fix, with the places of each page.
  const faintOn = (path: string, name: string, more: Partial<Visit> = {}) => pageWith({
    faint: [{ name, count: 1, colors: '#999999 on #ffffff', contrast: 2.8, needed: 4.5 }], ...more,
  }, { path });
  const faint = [faintOn('/a', '<p>'), faintOn('/b', '<i>'), faintOn('/c', '<p>')];
  const [hard, ...others] = together(faint.map((page) => ({ path: page.path, findings: findingsOf(page) })));
  expect(others).toEqual([]);
  expect(hard!.places.map(({ pages: on }) => on)).toEqual([['/a', '/c'], ['/b']]);
  expect(formatCheck({ pages: faint, findings: [hard!], notOpened: [] }).join('\n')).toContain(
    '(every page)\n    /a, /c:\n    - #999999 on #ffffff: contrast 2.8, needs 4.5: <p>\n    /b:\n    - ',
  );

  const text = formatCheck({ pages, findings, notOpened: ['/posts/:id'] }).join('\n');
  expect(text).toMatch(/\/about +100 +0\.9 s/);
  expect(text).toContain('A link has no name for people who cannot see it (every page)');
  expect(text).toContain('2 things to fix.');
  expect(text).toContain('Not opened: /posts/:id.');
});
