/** Selectors that Lynx has nothing for (`src/css/css-states.ts`, `src/css/css-classes.ts`), and `@layer` (`src/css/css-cascade.ts`). */
import { expect, it } from 'bun:test';
import { withoutLayers } from '../src/css/css-cascade.ts';
import { cssContext, toLynxCss } from '../src/css/lynx-css.ts';

function told(css: string) {
  const context = cssContext([css]);
  return { css: toLynxCss(css, context), notes: context.notes };
}

it('selects by a class what an element is not', () => {
  const { css, notes } = told('.tab:not(.active){top:0}.row:not(:last-child,.a.b) .x{top:0}.go:not(:hover){top:0}');
  expect(css).toBe('.tab.aw-not-0{top:0}.row.aw-not-1.aw-not-1 .x{top:0}.go{top:0}');
  expect(notes.states).toEqual([
    { className: 'aw-not-0', needs: ['tab'], lacks: [['active']] },
    { className: 'aw-not-1', needs: ['row'], lacks: [['aw-last-child'], ['a', 'b']] },
  ]);
  // Two rules that ask for the same share a class, and the page has its own.
  expect(told('.a:not(.b){top:0}.a:not(.b) i{left:0}').notes.states).toHaveLength(1);
  expect(told(':root:not([data-theme=light]){--x:1px}').notes.states).toEqual([{ className: 'aw-not-0', needs: [], lacks: [['aw-at-0']], isPage: true }]);
  expect(told('.a:enabled{top:0}').notes.states).toEqual([{ className: 'aw-not-0', needs: ['a'], lacks: [['aw-disabled']] }]);
  // As much as what it says weighs, where an app styles tags.
  expect(told('p{top:0}.a:not(.b){top:0}').css).toBe('.aw-p{top:0}.a.a.a.aw-not-0.aw-not-0.aw-not-0{top:0}');
  expect(told('.a:not(.b .c){top:0}').css).toBe('.a:not(.b .c){top:0}');
});

it('selects by a class what an element has in it', () => {
  const { css, notes } = told('.card:has(> .top .icon, + .end){top:0}.a:not(:has(.b)){top:0}body:has(.menu){top:0}');
  expect(css).toBe('.card.aw-has-0{top:0}.a.aw-not-0{top:0}page.aw-has-2{top:0}');
  expect(notes.has).toEqual([
    { className: 'aw-has-0', needs: ['card'], ways: [[['>', 'top'], [' ', 'icon']], [['+', 'end']]] },
    { className: 'aw-has-1', needs: ['a'], ways: [[[' ', 'b']]] },
    { className: 'aw-has-2', needs: [], ways: [[[' ', 'menu']]], isPage: true },
  ]);
});

it('selects by places of any sort, and by a part of an attribute', () => {
  const { css, notes } = told('.a:empty{top:0}.b:nth-of-type(2n){top:0}.c:only-child{top:0}.d[href^="http"]{top:0}.e:required{top:0}');
  expect(css).toBe('.a.aw-empty{top:0}.b.aw-nth-of-type-2n{top:0}.c.aw-only-child{top:0}.d.aw-at-0{top:0}.e.aw-at-1{top:0}');
  expect(notes.places).toEqual(['empty', 'nth-of-type(2n)', 'only-child']);
  expect(notes.attributes).toEqual([{ name: 'href', value: 'http', by: '^=', className: 'aw-at-0' }, { name: 'required', value: null, className: 'aw-at-1' }]);
});

it('writes out what :where() chooses between, on the element that it stands at', () => {
  expect(told(':where(.space > :not(:last-child)){top:0}').css).toBe('.space>.aw-not-0{top:0}');
  expect(told('.night:where(.dark, .dark *){top:0}').css).toBe('.night.dark,.dark .night{top:0}');
  expect(told('.box .night:is(.dark *){top:0}').css).toBe('.box .dark .night,.dark .box .night{top:0}');
});

it('has the rules of the layers in their order, and what is in none win over them all', () => {
  expect(withoutLayers(['.a{top:0}'])).toEqual(['.a{top:0}']);
  expect(withoutLayers(['@layer base,tools;.z{top:0}@layer tools{.b{top:0}}@layer base{h1{top:0}}'])).toEqual(['h1{top:0}.b{top:0}.z{top:0}']);
  // One of an earlier layer that names more, one in a condition, and a sheet without any.
  expect(withoutLayers(['.z{top:0}', '@layer base{.c.d{top:0}}@media (min-width:2px){@layer tools{.b{top:0}}}'])).toEqual([
    '.z.z{top:0}', '.c.d{top:0}@media (min-width:2px){.b.b{top:0}}@media (min-width:2px){}',
  ]);
  // The rules within another layer come before its own.
  expect(withoutLayers(['@layer a{.x{top:0}}@layer a.b{.y{top:0}}'])).toEqual(['.y{top:0}.x{top:0}']);
});
