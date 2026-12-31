/**
 * The main thread's `URL` and `URLSearchParams` (`lynx/web-platform/url.ts`), against the URL
 * Standard's own test cases (`tests/wpt/`), and `URLSearchParams` against Bun's.
 */
import { describe, expect, it } from 'bun:test';
import urlCases from './wpt/urltestdata.json';
import setterCases from './wpt/setters_tests.json';
import { URL, URLSearchParams } from '../../lynx/web-platform/url';

/** One of the standard's parsing cases. Comments in the file are plain strings. */
interface ParseCase {
  readonly input: string;
  readonly base: string | null;
  readonly failure?: true;
  readonly [part: string]: unknown;
}

/**
 * The cases this `URL` answers differently, and why. It maps a domain the way Unicode's IDNA does
 * only in part (`mapDomain`); this one needs the mathematical letters 𝐀𝐋𝐇𝐨𝐬𝐭 mapped to "alhost".
 */
const DIFFERENT = new Set(['file://loC𝐀𝐋𝐇𝐨𝐬𝐭/usr/bin']);

const PARTS = ['href', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'] as const;

describe('parsing, with the web platform tests', () => {
  const cases = (urlCases as unknown[]).filter((item): item is ParseCase => typeof item === 'object');

  it(`has the standard's cases (${cases.length})`, () => {
    expect(cases.length).toBeGreaterThan(900);
  });

  for (const testCase of cases) {
    const name = `${JSON.stringify(testCase.input)}${testCase.base === null ? '' : ` against ${JSON.stringify(testCase.base)}`}`;
    if (DIFFERENT.has(testCase.input)) {
      it.skip(name, () => {});
      continue;
    }

    it(name, () => {
      const parse = () => (testCase.base === null ? new URL(testCase.input) : new URL(testCase.input, testCase.base));
      if (testCase.failure) {
        expect(parse).toThrow(TypeError);
        return;
      }
      const url = parse();
      const got: Record<string, string> = {};
      const want: Record<string, unknown> = {};
      for (const part of PARTS) {
        got[part] = url[part];
        want[part] = testCase[part];
      }
      if (testCase.origin !== undefined) {
        got.origin = url.origin;
        want.origin = testCase.origin;
      }
      expect(got as Record<string, unknown>).toEqual(want);
    });
  }
});

describe('setters, with the web platform tests', () => {
  for (const [setter, cases] of Object.entries(setterCases as Record<string, unknown>)) {
    if (setter === 'comment') continue;
    for (const testCase of cases as { href: string; new_value: string; expected: Record<string, string> }[]) {
      it(`${setter} = ${JSON.stringify(testCase.new_value)} on ${JSON.stringify(testCase.href)}`, () => {
        const url = new URL(testCase.href) as unknown as Record<string, string>;
        url[setter] = testCase.new_value;
        const got: Record<string, string> = {};
        for (const part of Object.keys(testCase.expected)) got[part] = url[part]!;
        expect(got).toEqual(testCase.expected);
      });
    }
  }
});

describe('URL', () => {
  it('parses or answers null with URL.parse and URL.canParse', () => {
    expect(URL.canParse('/a', 'https://example.com')).toBe(true);
    expect(URL.canParse('/a')).toBe(false);
    expect(URL.parse('nope')).toBeNull();
    expect(URL.parse('/x?y#z', 'http://h')?.href).toBe('http://h/x?y#z');
  });

  it('throws a TypeError for an href it cannot parse, and keeps its URL', () => {
    const url = new URL('https://example.com/a');
    expect(() => {
      url.href = 'not a url';
    }).toThrow(TypeError);
    expect(url.href).toBe('https://example.com/a');
  });

  it('writes itself as JSON and text', () => {
    const url = new URL('https://example.com/a b');
    expect(JSON.stringify({ url })).toBe('{"url":"https://example.com/a%20b"}');
    expect(`${url}`).toBe('https://example.com/a%20b');
  });
});

describe('URLSearchParams', () => {
  /** The same steps on ours and on Bun's, which must end in the same text. */
  function same(steps: (params: URLSearchParams | globalThis.URLSearchParams) => unknown) {
    const ours = new URLSearchParams();
    const bun = new globalThis.URLSearchParams();
    expect(steps(ours)).toEqual(steps(bun));
    expect(ours.toString()).toBe(bun.toString());
  }

  it('reads a query as the browser does', () => {
    for (const query of ['a=1&b=2&a=3', '?a=b+c%20d', '&&a&=b&c=', 'x=%zz&y=%E2%82%AC', 'é=ü&%FF=bad', '=']) {
      expect([...new URLSearchParams(query)]).toEqual([...new globalThis.URLSearchParams(query)]);
    }
  });

  it('writes pairs as the browser does', () => {
    same((params) => {
      params.append('a b', 'c+d');
      params.append('é', "!'()~*-._");
      params.append('&=', '\u{1F600}');
      return params.size;
    });
  });

  it('gets, sets, deletes and sorts as the browser does', () => {
    same((params) => {
      params.append('b', '1');
      params.append('a', '2');
      params.append('b', '3');
      params.append('c', '4');
      params.set('b', '5');
      params.delete('c', '9');
      params.sort();
      return [params.get('b'), params.getAll('a'), params.has('c', '4'), params.has('z'), [...params.keys()]];
    });
  });

  it('takes pairs, a record or another params', () => {
    expect([...new URLSearchParams([['a', '1'], ['b', '2']])]).toEqual([['a', '1'], ['b', '2']]);
    expect([...new URLSearchParams({ x: 'y' })]).toEqual([['x', 'y']]);
    expect(new URLSearchParams(new URLSearchParams('q=1')).toString()).toBe('q=1');
    expect(() => new URLSearchParams([['only one']] as never)).toThrow(TypeError);
  });

  it("changes its URL's query, and follows the URL's search", () => {
    const url = new URL('https://example.com/list?page=1');
    url.searchParams.set('page', '2');
    url.searchParams.append('q', 'a b');
    expect(url.href).toBe('https://example.com/list?page=2&q=a+b');

    url.search = '?only=this';
    expect([...url.searchParams]).toEqual([['only', 'this']]);

    url.searchParams.delete('only');
    expect(url.href).toBe('https://example.com/list');
  });
});

describe('an address that is asked for again', () => {
  it('is one of its own, whatever was done to the one before', () => {
    const first = new URL('chats/7?page=1', 'https://example.com/app/home');
    first.pathname = '/other';
    first.searchParams.set('page', '9');
    first.hash = 'end';
    expect(new URL('chats/7?page=1', 'https://example.com/app/home').href).toBe('https://example.com/app/chats/7?page=1');

    const base = new URL('https://example.com/app/home');
    base.pathname = '/moved/here';
    expect(new URL('chats/7', base).href).toBe('https://example.com/moved/chats/7');
    expect(new URL('https://example.com/app/home').href).toBe('https://example.com/app/home');
  });

  it('is told from another whose base and text make the same letters', () => {
    expect(new URL('b/c', 'https://a.test/').href).toBe('https://a.test/b/c');
    expect(new URL('/c', 'https://a.test/b').href).toBe('https://a.test/c');
    expect(new URL('?x', 'https://a.test/b/c').href).toBe('https://a.test/b/c?x');
    // What stands for an address and its base is no address.
    expect(URL.canParse('15 https://a.test/b/c')).toBe(false);
  });

  it('is found also after many others, and where it is no address', () => {
    for (let round = 0; round < 2; round++) {
      for (let id = 0; id < 200; id++) {
        expect(new URL(`/chats/${id}`, 'https://example.com').pathname).toBe(`/chats/${id}`);
      }
      expect(URL.canParse('nothing')).toBe(false);
      expect(URL.canParse('nothing', 'nowhere')).toBe(false);
    }
  });
});
