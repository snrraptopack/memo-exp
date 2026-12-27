/** What the build says in plainer words before all else: `inherit` and its like, `@supports`, and browsers' prefixes (`plainCss`). */
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, walk, type CssNode } from 'css-tree';
import { plainCss } from '../src/css/lynx-css.ts';

const plain = (...files: string[]) => plainCss(files).map((css) => css.replace(/\s+/g, ' ').trim()).join('\n');

it('writes the first value of a property for `initial`, and for `unset` where nothing passes it on', () => {
  expect(plain('.a{padding:initial;border-left:unset;z-index:initial}')).toBe('.a{padding:0px;border-left:none;z-index:auto}');
  expect(plain('.a{margin:initial!important}')).toBe('.a{margin:0px!important}');
});

it('has a rule say in a variable what others inherit from it', () => {
  expect(plain('.card{font-weight:600}h1{font-weight:inherit}')).toBe('.card{--aw-its-font-weight:600;font-weight:600}h1{font-weight:var(--aw-its-font-weight, normal)}');
  // In whichever file it is.
  expect(plain('h1{font-weight:inherit}', '.card{font-weight:600}')).toBe('h1{font-weight:var(--aw-its-font-weight, normal)}\n.card{--aw-its-font-weight:600;font-weight:600}');
  expect(plain('.a{font-size:inherit}')).toBe('.a{font-size:1em}');
});

it('leaves out an `inherit` that is so already, as with the letters of a tag that has none of its own', () => {
  expect(plain('button{font:inherit;color:red}')).toBe('button{color:red}');
  expect(plain('strong{font-weight:inherit}')).toContain('var(--aw-its-font-weight');
});

it('takes the letters of a tag for its own where the first styles of native pages give it some', () => {
  const followed = ['font-weight', 'font-style', 'font-family', 'font-size', 'line-height', 'text-align', 'color'];
  const own: string[] = [];
  walk(parse(readFileSync(join(import.meta.dir, '../lynx/styles/html.css'), 'utf8')), {
    visit: 'Rule',
    enter({ prelude, block }) {
      const said = block.children.toArray().flatMap((node: CssNode) => (node.type === 'Declaration' && followed.includes(node.property) ? [node.property] : []));
      const selectors = prelude.type === 'SelectorList' ? prelude.children.toArray() : [];
      for (const selector of selectors) {
        const [only, ...others] = selector.type === 'Selector' ? selector.children.toArray() : [];
        if (only?.type === 'ClassSelector' && others.length === 0) {
          own.push(...said.map((property) => `${only.name.replace(/^aw-/, '')} ${property}`));
        }
      }
    },
  });
  expect(own.length).toBeGreaterThan(10);
  // A tag that is missing in `OWN_LETTERS` would have its rule left out.
  const missed = own.filter((one) => {
    const [tag, property] = one.split(' ');
    return plain(`${tag}{${property}:inherit}`) === `${tag}{}` || plain(`${tag}{${property}:inherit}`) === '';
  });
  expect(missed).toEqual([]);
});

it('answers `@supports` as a browser of today, and as a native page does where an app may have another way', () => {
  expect(plain('@supports (backdrop-filter: blur(4px)){.a{top:0}}')).toBe('.a{top:0}');
  expect(plain('@supports not (display: grid){.a{top:0}}')).toBe('');
  expect(plain('@supports selector(:focus-visible){.a{top:0}}')).toBe('.a{top:0}');
  expect(plain('@supports (-moz-appearance: none){.a{top:0}}')).toBe('');
  expect(plain('@supports (animation-timeline: scroll()){.a{top:0}}')).toBe('');
  expect(plain('@supports (gap: 1px) and (not (display: nothing)){.a{top:0}}')).toBe('.a{top:0}');
  expect(plain('@media (width>=9px){@supports (color: red) or (color: nothing-such){.a{top:0}}}')).toContain('{.a{top:0}}');
});

it('uses the names without a prefix, once', () => {
  expect(plain('.a{-webkit-text-stroke:1px red}')).toBe('.a{text-stroke:1px red}');
  expect(plain('.a{-webkit-mask-image:url(a.png);mask-image:url(a.png)}')).not.toContain('-webkit-mask-image');
  expect(plain('.a{color:red;-webkit-text-fill-color:transparent}')).toMatch(/^\.a\{color:(?:transparent|#0000)\}$/);
});

it('keeps a z-index within `isolation: isolate`, in an app that has one below 0', () => {
  expect(plain('.a{isolation:isolate}.b{z-index:-1}')).toBe('.a{z-index:0}.b{z-index:-1}');
  expect(plain('.a{isolation:isolate}.b{z-index:1}')).toContain('isolation:isolate');
});
