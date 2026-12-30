/** Dates and numbers on a native page (`lynx/locales/`), and its random numbers (`lynx/web-platform/chacha20.ts`). */
import { expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { localeData } from '../apis/locales/locale-data.js';
import { findLocale, setBundledLocales, setHostLocales } from '../lynx/locales/data';
import { chacha20 } from '../lynx/web-platform/chacha20';
import { DateTimeFormat } from '../lynx/locales/dates';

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

it('makes random bytes as ChaCha20 does', () => {
  // The first block for a key of zeros: RFC 8439, appendix A.1, test vector 1.
  expect(Buffer.from(chacha20(new Uint8Array(32), 64)).toString('hex')).toBe(
    '76b8e0ada0f13d90405d6ae55386bd28bdd219b8a08ded1aa836efcc8b770dc7'
    + 'da41597c5157488d7724e03fb8d84a376a43b8f41518a11cc387b669b2ee6586',
  );
});
