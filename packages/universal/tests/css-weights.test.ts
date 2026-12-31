/**
 * Which of two rules wins, in the CSS the app wrote and in what Lynx gets (`src/css/css-weights.ts`, `src/css/css-cascade.ts`).
 * Lynx counts the classes of a selector, and then goes by the order, which is what `winner` does.
 */
import { expect, it } from 'bun:test';
import { parse, walk } from 'css-tree';
import { withoutLayers } from '../src/css/css-cascade.ts';
import { scaleOf } from '../src/css/css-weights.ts';
import { cssContext, toLynxCss } from '../src/css/lynx-css.ts';

/** The `top` that an element ends up with that is all that some selector in `css` asks for. */
function winner(css: string): string {
  const scale = scaleOf([css]);
  const [plain] = withoutLayers([css], scale);
  const written = toLynxCss(plain!, cssContext([plain!], [], '', '', scale));
  let best = { weight: -1, value: '' };
  walk(parse(written), {
    visit: 'Rule',
    enter(rule) {
      const declaration = rule.block.children.toArray().at(-1);
      const value = declaration?.type === 'Declaration' && declaration.value.type === 'Value' ? declaration.value.children.first : null;
      const selectors = rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray() : [];
      const weight = Math.max(...selectors.map((selector) => (
        // Lynx counts a tag that is left, too, as less than any class.
        selector.type === 'Selector' ? selector.children.toArray().reduce((sum, { type }) => sum + (type === 'ClassSelector' ? 1 : type === 'TypeSelector' ? 0.01 : 0), 0) : 0
      )));
      if (weight >= best.weight) {
        best = { weight, value: value?.type === 'Identifier' ? value.name : '' };
      }
    },
  });
  return best.value;
}

it('has what stands in a :where() weigh nothing', () => {
  expect(winner('.a{color:blue}:where(.a){color:red}')).toBe('blue');
  expect(winner('button{color:blue}:where(.a.b){color:red}')).toBe('blue');
  expect(winner('.a{color:blue}:where(.a,#b):where(:not(.c.d)){color:red}')).toBe('blue');
  expect(winner('button{color:blue}:where([data-x]:hover){color:red}')).toBe('blue');
  // The two are not one rule in pieces, though they ask for the same class (`src/css/css-rules.ts`).
  expect(winner('.a{background:blue}:where(.a){background:red}')).toBe('blue');
  expect(winner('.a{background:blue}p{top:0}:where(.a){background:red}')).toBe('blue');
  // Of two that weigh nothing, the later one, and a class beside it counts.
  expect(winner(':where(.a){color:red}:where(.b){color:blue}')).toBe('blue');
  expect(winner('.a:where(.b){color:blue}:where(.a,.b,.c){color:red}')).toBe('blue');
});

it('keeps that where a step writes a rule again', () => {
  const written = (css: string) => {
    const scale = scaleOf([css]);
    return toLynxCss(css, cssContext([css], [], '', '', scale));
  };
  // A size that grows with the window, and a place by its name in another grid than the first.
  expect(written('.b{top:0}:where(.a){font-size:clamp(1rem,2vw,3rem)}')).not.toMatch(/\.a\.a/);
  const placed = written('.g{grid-template-areas:"x y"}.h{grid-template-areas:"y x"}.a{grid-area:x}:where(.a){grid-area:y}');
  expect(placed).toMatch(/\.h>\.a\.a/);
  expect(placed).toMatch(/\.h>\.a\{/);
});

it('has a class win over any tags there are, and an id over any classes', () => {
  expect(winner('.a{color:blue}nav ul li a{color:red}')).toBe('blue');
  expect(winner('.a{color:blue}main nav ul li a:where(.b){color:red}')).toBe('blue');
  expect(winner('#a{color:blue}.a.b.c.d.e p{color:red}')).toBe('blue');
  expect(winner('.a.b{color:blue}.a nav ul li a{color:red}')).toBe('blue');
});

it('has a later layer win, however much the rules of an earlier one name', () => {
  expect(winner('@layer base,tools;@layer base{.a.b{color:red}}@layer tools{button{color:blue}}')).toBe('blue');
  expect(winner('@layer base,tools;@layer base{#title{color:red}}@layer tools{.a{color:blue}}')).toBe('blue');
  expect(winner('@layer base{#title.a.b{color:red}}*{color:blue}')).toBe('blue');
  expect(winner('@layer a,b,c;@layer c{.a{color:blue}}@layer b{.a.b.c{color:red}}@layer a{#x .a.b.c.d{color:red}}')).toBe('blue');
  expect(winner('@layer a,b;@layer b{:where(.x){color:blue}}@layer a{.a.b.c{color:red}}')).toBe('blue');
  expect(winner('@layer a,b;@layer b{:where(.x,.y button){color:blue}}@layer a{.a.b.c{color:red}}')).toBe('blue');
  // Within a layer, and among the rules in none, it goes by what they name.
  expect(winner('@layer a,b;@layer a{.x.y.z.w{color:red}}@layer b{.a.b{color:blue}.a{color:red}button{color:red}}')).toBe('blue');
  expect(winner('@layer a{.x.y.z.w{color:red}}.a.b{color:blue}.a{color:red}button{color:red}')).toBe('blue');
});

it('has a rule in a @media or @container weigh what it does without', () => {
  const asked = ['@media (prefers-reduced-motion:reduce)', '@container (width>9px)'];
  for (const at of asked) {
    // More classes win over fewer, whichever is in it.
    expect(winner(`.a.b{color:blue}${at}{.a{color:red}}`)).toBe('blue');
    expect(winner(`.a{color:blue}${at}{button{color:red}}`)).toBe('blue');
    expect(winner(`nav a{color:blue}${at}{a{color:red}}`)).toBe('blue');
    expect(winner(`${at}{.a.b{color:blue}}.a{color:red}`)).toBe('blue');
    // Of two that weigh as much, the later one.
    expect(winner(`.a{color:red}${at}{.a{color:blue}}`)).toBe('blue');
    expect(winner(`${at}{.a{color:red}}.b{color:blue}`)).toBe('blue');
    expect(winner(`${at}{button{color:red}}button{color:blue}`)).toBe('blue');
    expect(winner(`${at}{@media (orientation:landscape){.a{color:red}}.b{color:blue}}`)).toBe('blue');
    expect(winner(`@layer x,y;@layer y{.b{color:blue}}@layer x{${at}{.a.b.c{color:red}}}`)).toBe('blue');
  }
});

it('writes a class no more often than it takes', () => {
  expect(scaleOf(['.a{top:0}.a.b{top:0}'])).toMatchObject({ tag: 1, class: 1 });
  expect(scaleOf(['.a{top:0}ul li{top:0}'])).toMatchObject({ tag: 1, class: 3 });
  // The scope of a component is a `:where()` too, and no reason to.
  expect(scaleOf(['.a:where([data-aw-s-ab]){top:0}'])).toMatchObject({ tag: 1, class: 1 });
  expect(withoutLayers(['@layer a{h1{top:0}}@layer b{.b{top:0}}.c{top:0}'])).toEqual(['h1{top:0}.b{top:0}.c{top:0}']);
});

it('tells the page how much a rule weighs, where it could not know', () => {
  const css = '@layer a{.a.b.c{display:flex}}.a{display:block}';
  const scale = scaleOf([css]);
  const [plain] = withoutLayers([css], scale);
  const context = cssContext([plain!], [], '', '', scale);
  toLynxCss(plain!, context);
  expect(context.notes.hints.map(({ classes, weight }) => [classes.join('.'), weight])).toEqual([['a.b.c', undefined], ['a', 9]]);
  expect(cssContext(['nav ul li a{top:0}']).notes.scale).toEqual({ tag: 1, class: 5 });
  expect(cssContext(['ul li{top:0}']).notes.scale).toBeUndefined();
});
