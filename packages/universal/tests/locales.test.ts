/** Dates and numbers on a native page (`lynx/locales/`), and its random numbers (`lynx/web-platform/chacha20.ts`). */
import { expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { localeData } from '../apis/locales/locale-data.js';
import { findLocale, setBundledLocales, setHostLocales } from '../lynx/locales/data';
import { chacha20 } from '../lynx/web-platform/chacha20';
import { DateTimeFormat, writeDate, type DateOptions, type Shows } from '../lynx/locales/dates';

setBundledLocales(localeData(['en-US', 'en-GB', 'de-DE']));

it('writes dates, numbers and words as Chrome does', async () => {
  const { outputs } = await Bun.build({ entrypoints: [join(import.meta.dir, 'locales-check.ts')], target: 'node' });
  const { stdout, stderr } = spawnSync('node', ['--input-type=module', '-'], { input: await outputs[0]!.text(), encoding: 'utf8' });
  expect(stderr).toBe('');
  const { asked, different } = JSON.parse(stdout) as { asked: number; different: string[] };
  expect(asked).toBeGreaterThan(10_000);
  expect(different).toEqual([]);
}, 60_000);

it("writes in the person's language unless the app names one the page has", () => {
  setHostLocales({ languages: localeData(['fr-CA']), timeZone: 'America/Toronto' });
  expect(findLocale(undefined).locale).toBe('fr-CA');
  expect(findLocale('de').locale).toBe('de-DE');
  expect(findLocale(['xx', 'en-GB']).locale).toBe('en-GB');
  expect(findLocale('nl-NL').locale).toBe('fr-CA');
  expect(() => findLocale('not a tag')).toThrow(RangeError);
  expect(new DateTimeFormat().resolvedOptions().timeZone).toBe('America/Toronto');
  expect(() => new DateTimeFormat('en', { timeZone: 'Asia/Tokyo' }).format()).toThrow("device's own time zone");
  setHostLocales({ languages: [], timeZone: 'UTC' });
});

it('writes a date as if it had written none before, also where the clocks change', () => {
  const zone = process.env.TZ;
  const looks: readonly [Shows, DateOptions | undefined][] = [
    ['date', { weekday: 'long', day: 'numeric', month: 'long' }], ['date', undefined], ['time', { hour: '2-digit', minute: '2-digit' }],
    ['time', undefined], ['all', undefined], ['date', { dateStyle: 'full', timeZone: 'UTC' }], ['date', { month: 'short', timeZoneName: 'short' }],
  ];
  try {
    for (const timeZone of ['America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe', 'America/Sao_Paulo', 'Africa/Accra']) {
      process.env.TZ = timeZone;
      setHostLocales({ languages: [], timeZone });
      let seed = 11;
      const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
      // Around both changes of a year, some of them again and again, and a few long ago.
      const starts = [Date.UTC(2026, 2, 8), Date.UTC(2026, 10, 1), Date.UTC(2017, 9, 15), Date.UTC(2017, 1, 18), Date.UTC(2026, 3, 4), Date.UTC(1921, 5, 1)];
      for (let time = 0; time < 700; time += 1) {
        const date = new Date(starts[random(starts.length)]! + random(3 * 24 * 60) * 60_000 + random(60) * 1000);
        for (const [shows, options] of looks) {
          const parts = new DateTimeFormat('en-GB', options, shows).formatToParts(date).map(({ value }) => value).join('');
          expect(writeDate(date, 'en-GB', options, shows)).toBe(parts.replace(/[\u202f\u2009]/g, ' '));
        }
      }
    }
  } finally {
    if (zone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = zone;
    }
    setHostLocales({ languages: [], timeZone: 'UTC' });
  }
});

it('tells each of the options apart, also in one object that the app changes', () => {
  const date = new Date(Date.UTC(2026, 4, 6, 15, 4, 5));
  const base: DateOptions = { hour: 'numeric', minute: '2-digit' };
  const others: DateOptions[] = [
    {}, { weekday: 'long' }, { day: '2-digit' }, { month: 'long' }, { year: 'numeric' }, { hour: '2-digit' }, { minute: 'numeric' }, { second: '2-digit' },
    { hour12: true }, { hour12: false }, { hourCycle: 'h23' }, { hourCycle: 'h12' }, { timeZone: 'UTC' }, { timeZoneName: 'short' },
  ];
  const asOne = {} as Record<string, unknown>;
  for (let round = 0; round < 2; round += 1) {
    for (const other of [...others, ...others.map((one) => ({ ...base, ...one })), { dateStyle: 'long' }, { timeStyle: 'short' }, { timeStyle: 'long' }] as DateOptions[]) {
      Object.keys(asOne).forEach((key) => delete asOne[key]);
      Object.assign(asOne, other);
      for (const locale of ['en-US', 'de-DE', undefined, ['en-GB']]) {
        expect(writeDate(date, locale, asOne, 'all')).toBe(new DateTimeFormat(locale, other, 'all').format(date));
      }
    }
  }
});

it('makes random bytes as ChaCha20 does', () => {
  // The first block for a key of zeros: RFC 8439, appendix A.1, test vector 1.
  expect(Buffer.from(chacha20(new Uint8Array(32), 64)).toString('hex')).toBe(
    '76b8e0ada0f13d90405d6ae55386bd28bdd219b8a08ded1aa836efcc8b770dc7'
    + 'da41597c5157488d7724e03fb8d84a376a43b8f41518a11cc387b669b2ee6586',
  );
});
