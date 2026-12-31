/** Selectors that Lynx has nothing for (`src/css/css-states.ts`, `src/css/css-classes.ts`), and `@layer` (`src/css/css-cascade.ts`). */
import { expect, it } from 'bun:test';
import { withFirstValues, withoutLayers } from '../src/css/css-cascade.ts';
import { clipFor } from '../src/shared/clips.ts';
import { forFingers, withSchemeOfPage } from '../src/css/css-queries.ts';
import { cssContext, flatCss, plainCss, toLynxCss } from '../src/css/lynx-css.ts';

function told(css: string) {
  const context = cssContext([css]);
  return { css: toLynxCss(css, context), notes: context.notes };
}

it('selects by a class what an element is not', () => {
  const { css, notes } = told('.tab:not(.active){top:0}.row:not(:last-child,.a.b) .x{top:0}.go:not(:hover){top:0}');
  expect(css).toBe('.tab.aw-not-0{top:0}.row.aw-not-1.aw-not-1 .x{top:0}.go.aw-not-2{top:0}');
  expect(notes.states).toEqual([
    { className: 'aw-not-0', needs: ['tab'], lacks: [['active']] },
    { className: 'aw-not-1', needs: ['row'], lacks: [['aw-last-child'], ['a', 'b']] },
    { className: 'aw-not-2', needs: ['go'], lacks: [['aw-hover']] },
  ]);
  // Two rules that ask for the same share a class, and the page has its own.
  expect(told('.a:not(.b){top:0}.a:not(.b) i{left:0}').notes.states).toHaveLength(1);
  expect(told(':root:not([data-theme=light]){--x:1px}').notes.states).toEqual([{ className: 'aw-not-0', needs: [], lacks: [['aw-at-0']], isPage: true }]);
  expect(told('.a:enabled{top:0}').notes.states).toEqual([{ className: 'aw-not-0', needs: ['a'], lacks: [['aw-disabled']] }]);
  // As much as what it says weighs, where an app styles tags.
  expect(told('p{top:0}.a:not(.b){top:0}').css).toBe('.aw-p{top:0}.a.a.a.aw-not-0.aw-not-0.aw-not-0{top:0}');
  expect(told('.a:optional{top:0}').notes.states).toEqual([{ className: 'aw-not-0', needs: ['a'], lacks: [['aw-at-0']] }]);
  // Of several elements there is no such class, and the rule goes (`dropLostSelectors`).
  expect(told('.a:not(.b .c){top:0}').css).toBe('');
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
  expect(told('.night:where(.dark, .dark *){top:0}').css).toBe('.night.night.night.dark,.dark .night.night.night{top:0}');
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

it('has the value that a variable is registered with', () => {
  expect(withFirstValues('@property --turn{syntax:"<angle>";inherits:false;initial-value:0deg}.a{rotate:var(--turn)}')).toBe(':root{--turn:0deg}.a{rotate:var(--turn)}');
  expect(withFirstValues('.a{top:0}')).toBe('.a{top:0}');
});

it('selects by the size of a box around, wherever that stands in a selector', () => {
  const { css, notes } = told('.list{container:side / inline-size}@container side (min-width:400px){.list .card{top:0}}@container (width>9px){.b{top:0}}');
  expect(css).toBe('.list.list.list{}.aw-size-0 .list.list.list .card.card.card,.list.list.list.aw-size-0 .card.card.card{top:0}.aw-size-1 .b.b.b{top:0}');
  expect(notes.containers).toEqual([{ name: 'side', query: '(min-width:400px)', className: 'aw-size-0' }, { name: '', query: '(width>9px)', className: 'aw-size-1' }]);
  expect(notes.hints[0]).toMatchObject({ classes: ['list'], container: true, containerName: 'side' });
});

it('leaves a shape that goes by the size of its box to the page', () => {
  const { css, notes } = told('.a{clip-path:polygon(0 0,100% 0,50% 100%)}.b{clip-path:inset(4px)}');
  expect(css).toBe('.a{clip-path:none}.b{clip-path:inset(4px)}');
  expect(notes.hints.map(({ clip }) => clip)).toEqual(['polygon(0 0,100%0,50% 100%)', '']);
  expect(clipFor('polygon(50%0, 100% 100%, 0 calc(100% - 10px))', 100, 50)).toBe('path("M50 0 L100 50 L0 40 Z")');
  expect(clipFor('circle(40%)', 100, 50)).toBe('circle(31.62px at 50px 25px)');
  expect(clipFor('circle(closest-side at top left)', 100, 50)).toBe('circle(0px at 0px 0px)');
  expect(clipFor('ellipse(closest-side farthest-side at 25% 50%)', 100, 50)).toBe('ellipse(25px 25px at 25px 25px)');
});

it('has a drop shadow of a box with a background be the shadow of the box', () => {
  expect(told('.a{background:red;filter:drop-shadow(0 1px 2px blue)}').css).toBe('.a{background:red;box-shadow:0 1px 2px blue}');
  expect(told('.a{filter:drop-shadow(0 1px 2px blue)}').css).toContain('filter:drop-shadow');
});

it('has the page say what @media asks of more than its size', () => {
  const { css, notes } = told('@media (hover:hover){.a{top:0}:root{--x:1px}.dark .b{top:0}}@media (min-width:9px){.c{top:0}}@media print{.d{top:0}}@media (hover: hover){.e{top:0}}');
  expect(css).toBe('.aw-media-0 .a.a.a{top:0}:root.aw-media-0{--x:1px}.aw-media-0.dark.dark.dark .b.b.b,.aw-media-0 .dark.dark.dark .b.b.b{top:0}@media (min-width:9px){.c.c.c.c{top:0}}.aw-media-0 .e.e.e{top:0}');
  expect(notes.medias).toEqual([{ query: '(hover:hover)', className: 'aw-media-0' }]);
});

it('asks the page for the dark look where the engine can not be told of it', () => {
  const css = '.a{top:0}@media (prefers-color-scheme:dark) and (min-width:9px){.a{top:1px}}@media (min-width:9px){.b{top:0}}';
  // A phone's engine knows.
  expect(told(css).notes.medias).toBeUndefined();
  const { css: written, notes } = told(withSchemeOfPage(css));
  expect(written).toBe('.a.a.a{top:0}.aw-media-0 .a.a.a{top:1px}@media (min-width:9px){.b.b.b.b{top:0}}');
  expect(notes.medias).toEqual([{ query: '(prefers-color-scheme:dark) and (min-width:9px)', className: 'aw-media-0' }]);
});

it('settles what is for a mouse or a finger as a phone app is built', () => {
  expect(forFingers('@media (hover:hover){.a:hover{top:0}}@media (min-width:9px){@media (pointer:coarse){.b{top:0}.c{top:0}}}@media (hover:none) and (width>9px){.d{top:0}}'))
    .toBe('@media (min-width:9px){.b{top:0}.c{top:0}}@media (hover:none) and (width>9px){.d{top:0}}');
  expect(forFingers('.a{top:0}')).toBe('.a{top:0}');
  // No phone has a window with a title bar.
  expect(forFingers('@media (display-mode:borderless),(display-mode:window-controls-overlay){.a{top:0}}@media (display-mode:standalone){.b{top:0}}')).toBe('@media (display-mode:standalone){.b{top:0}}');
});

it('has the handle of a window by its name in Lynx', () => {
  expect(plainCss(['.a{app-region:drag}.b{-webkit-app-region:no-drag}'])).toEqual(['.a{-x-app-region:drag}.b{-x-app-region:no-drag}']);
});

it('says in other words what Lynx has in others', () => {
  const css = (declarations: string) => toLynxCss(flatCss(`.a{${declarations}}`), cssContext([declarations]));
  expect(css('filter:grayscale(1)')).toBe('.a{filter:grayscale(1)}');
  expect(css('filter:blur(4px) brightness(1.2) opacity(50%)')).toBe('.a{filter:blur(4px);opacity:0.5}');
  expect(css('background:linear-gradient(red,#00f) fixed')).not.toContain('fixed');
  expect(css('display:table')).toBe('.a{display:linear;width:fit-content}');
  expect(css('display:table;width:9px')).toBe('.a{width:9px;display:linear}');
  expect(css('--c:oklch(63.7% 0.237 25.331);color:oklch(0.7 0.1 200 / 50%)')).toBe('.a{--c: #fb2c36;color:#40b1b780}');
  expect(css('font-family:monospace')).toContain('monospace,Consolas');
});

it('notes how many lines a text has, and what an item of a list is marked with', () => {
  const hints = (css: string) => told(css).notes.hints[0];
  expect(told('.a{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}').css).toBe('.a{display:linear;text-overflow:ellipsis;overflow:hidden;overflow:hidden}');
  expect(hints('.a{-webkit-line-clamp:2}')).toMatchObject({ lines: 2 });
  expect(hints('.a{line-clamp:none}')).toMatchObject({ lines: 0 });
  expect(hints('.a{list-style:none}')).toMatchObject({ list: 'none', marker: false });
  expect(hints('.a{list-style:inside "– "}')).toMatchObject({ list: '"– "', listInside: true });
  // A rule for a marker is one for a box of its own.
  expect(told('li::marker{color:red}').css).toBe('.aw-li--marker{color:red}');
  expect(told('li::marker{content:none}').notes.hints).toEqual([{ classes: ['aw-li'], marker: false, list: 'none' }]);
});
