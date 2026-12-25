/**
 * A page's head tags in the HTML the server sends (`src/page-head.ts`): written into the template's
 * head, with the template's tags they override kept where the browser can bring them back.
 */
import { describe, expect, it } from 'bun:test';
import { withPageHead } from '../src/page-head';

const TEMPLATE = '<!doctype html><html><head><meta charset="utf-8"><title>Triaxis</title>'
  + '<meta name="description" content="Signals"><meta name="viewport" content="width=device-width"></head><body><div id="root">';

describe('a page\'s head tags', () => {
  it('replace the template\'s tags for the keys they set without leaving duplicate raw tags', () => {
    const html = withPageHead(TEMPLATE, [
      { key: 'title', html: '<title data-aw-head>Pricing · Triaxis</title>' },
      { key: 'meta:name:description', html: '<meta name="description" content="Plans" data-aw-head>' },
    ]);

    expect(html).toContain('<title data-aw-head>Pricing · Triaxis</title>');
    expect(html).toContain('<meta name="description" content="Plans" data-aw-head>');
    // Exactly one <title> and one <meta name="description"> in the raw HTML for crawlers.
    expect(html.match(/<title\b/gi)).toHaveLength(1);
    expect(html.match(/<meta\b[^>]*name="description"/gi)).toHaveLength(1);
    expect(html).toContain('<script type="application/json" data-aw-head-original>');
    expect(html).not.toContain('<title>Triaxis</title>');
  });

  it('add a tag the template does not have, and leave everything else', () => {
    const html = withPageHead(TEMPLATE, [{ key: 'meta:property:og:title', html: '<meta property="og:title" content="Pricing" data-aw-head>' }]);

    expect(html).toBe(TEMPLATE.replace('</head>', '<meta property="og:title" content="Pricing" data-aw-head></head>'));
  });

  it('match a meta tag by its whole value, quoted or not', () => {
    const template = '<head><meta name=description content=a><meta name="description-long" content="b"></head>';
    const html = withPageHead(template, [{ key: 'meta:name:description', html: '<meta name="description" content="c" data-aw-head>' }]);

    expect(html).toContain('<meta name="description-long" content="b">');
    expect(html).toContain('<meta name="description" content="c" data-aw-head>');
    expect(html).not.toContain('<meta name=description content=a>');
    expect(html).toContain('<script type="application/json" data-aw-head-original>');
  });

  it('change nothing for a page with no head tags', () => {
    expect(withPageHead(TEMPLATE, [])).toBe(TEMPLATE);
  });
});
