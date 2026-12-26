/** A lazy route's styles linked in the head of a page the server renders (`src/route-styles.ts`). */
import { describe, expect, it } from 'bun:test';
import { withRouteFiles, withRouteScripts, withRouteStyles } from '../src/route-styles';

const styles = {
  './Profile.tsx#Profile': ['/assets/Profile.css', '/assets/shared.css'],
  './Admin.tsx#Admin': ['/assets/shared.css', '/assets/Admin.css'],
};

describe('withRouteStyles', () => {
  it('links the styles of the rendered route components before the head closes', () => {
    const prefix = '<html><head><title>x</title></head><body><div id="root">';
    expect(withRouteStyles(prefix, ['./Profile.tsx#Profile'], styles)).toBe(
      '<html><head><title>x</title><link rel="stylesheet" href="/assets/Profile.css">'
      + '<link rel="stylesheet" href="/assets/shared.css"></head><body><div id="root">',
    );
  });

  it('links a stylesheet two routes share once, and none the document links already', () => {
    const prefix = '<head><link rel="stylesheet" href="/assets/Admin.css"></head><body>';
    const linked = withRouteStyles(prefix, ['./Profile.tsx#Profile', './Admin.tsx#Admin'], styles);
    expect(linked.match(/shared\.css/g)).toHaveLength(1);
    expect(linked.match(/Admin\.css/g)).toHaveLength(1);
  });

  it('leaves the document alone with no styles, no rendered split routes, or unknown keys', () => {
    const prefix = '<head></head><body>';
    expect(withRouteStyles(prefix, ['./Profile.tsx#Profile'], undefined)).toBe(prefix);
    expect(withRouteStyles(prefix, [], styles)).toBe(prefix);
    expect(withRouteStyles(prefix, ['./Other.tsx#Other'], styles)).toBe(prefix);
  });

  it('puts the links before the outlet when the template has no head', () => {
    expect(withRouteStyles('<body><div id="root">', ['./Profile.tsx#Profile'], { './Profile.tsx#Profile': ['/a.css'] }))
      .toBe('<body><div id="root"><link rel="stylesheet" href="/a.css">');
  });

  it('preloads the scripts of the rendered route components that the page does not name already', () => {
    const scripts = { profile: ['/a/profile.js', '/a/shared.js', '/a/index.js', '/a/vendor.js'], admin: ['/a/admin.js', '/a/shared.js'] };
    const prefix = '<head><script type="module" crossorigin src="/a/index.js"></script><link rel="modulepreload" crossorigin href="/a/vendor.js"></head>';
    const preload = (name: string, nonce = '') => `<link rel="modulepreload" crossorigin href="/a/${name}.js"${nonce}>`;
    const page = prefix.slice(0, -'</head>'.length);
    expect(withRouteScripts(prefix, ['profile', 'admin'], scripts, undefined))
      .toBe(`${page}${preload('profile')}${preload('shared')}${preload('admin')}</head>`);
    expect(withRouteScripts(prefix, ['admin'], scripts, 'n1')).toContain(preload('admin', ' nonce="n1"'));
    // A page without a script of its own runs none of its routes' either.
    expect(withRouteScripts('<head></head>', ['profile'], scripts, undefined)).toBe('<head></head>');
    expect(withRouteScripts(prefix, ['other'], scripts, undefined)).toBe(prefix);
    expect(withRouteScripts(prefix, ['profile'], undefined, undefined)).toBe(prefix);
  });

  it('links a build\'s files again for each document and each set of routes', () => {
    const files = { routeStyles: { a: ['/a.css'] }, routeScripts: { a: ['/a.js'], b: ['/b.js'] } };
    const head = (title: string) => `<head><title>${title}</title><script type="module" src="/i.js"></script></head>`;
    const link = (title: string, key: string, nonce?: string) => withRouteFiles(head(title), [key], files, nonce);
    for (let round = 0; round < 2; round++) {
      expect(link('one', 'a')).toContain('<title>one</title><script type="module" src="/i.js"></script><link rel="stylesheet" href="/a.css"><link rel="modulepreload" crossorigin href="/a.js">');
      expect(link('one', 'b')).toContain('/b.js');
      expect(link('one', 'b')).not.toContain('/a.');
      expect(link('two', 'a')).toContain('<title>two</title>');
      expect(link('two', 'a', `n${round}`)).toContain(`nonce="n${round}"`);
      expect(withRouteFiles(head('two'), ['a'], { ...files, routeStyles: { a: [`/b${round}.css`] } }, undefined)).toContain(`/b${round}.css`);
    }
  });

  it('escapes the URL as an attribute', () => {
    expect(withRouteStyles('<head></head>', ['k'], { k: ['/a.css?x="1"&y'] }))
      .toBe('<head><link rel="stylesheet" href="/a.css?x=&quot;1&quot;&amp;y"></head>');
  });
});
