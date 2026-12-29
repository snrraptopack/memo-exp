import { describe, expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../../src/css/lynx-css.ts';
import { setStyleNotes, stylesDiffer } from '../../lynx/styles/style-notes';

it('turns scope selectors into the classes the native tree sets', () => {
  const css = `
    .row:where([data-aw-s-ab-cd]) { padding: 4px; }
    .row.done:where([data-aw-s-ab-cd]) .title:where([data-aw-s-ab-cd]) { color: gray; }
  `;

  expect(toLynxCss(css)).toBe(
    '.row.aw-s-ab-cd{padding:4px}'
      + '.row.done.aw-s-ab-cd .title.aw-s-ab-cd{color:gray}',
  );
});

it('gives :disabled and the document elements their native counterparts', () => {
  const css = `
    .add:where([data-aw-s-ab-cd]):disabled { opacity: 0.5; }
    body { background-color: #eee; }
    html, :root { color: black; }
  `;

  expect(toLynxCss(css)).toBe(
    '.add.aw-s-ab-cd.aw-disabled{opacity:0.5}'
      + 'page{background-color:#eee}'
      + 'page,:root{color:black}',
  );
});

it('gives an attribute a class that stands for it, which the native tree sets', () => {
  const css = `
    .add:where([data-aw-s-ab-cd])[aria-disabled="true"] { opacity: 0.5; }
    .other[aria-disabled=true] { opacity: 0.4; }
    .kept[aria-disabled="false"] { opacity: 1; }
  `;

  expect(toLynxCss(css)).toBe(
    '.add.aw-s-ab-cd.aw-at-0{opacity:0.5}'
      + '.other.aw-at-0{opacity:0.4}'
      + '.kept.aw-at-1{opacity:1}',
  );
});

it('has a field with `field-sizing: content` grow by a height of its own, unless its rule gives another', () => {
  expect(toLynxCss('.note { max-height: 9em; field-sizing: content; }')).toBe('.note{height:auto;max-height:9em}');
  expect(toLynxCss('.note { height: 40px; field-sizing: content; }')).toBe('.note{height:auto;height:40px}');
});

it("keeps a field's ::placeholder, after the class that stands for its scope", () => {
  expect(toLynxCss('.input:where([data-aw-s-ab-cd])::placeholder { color: #8fa59a; }'))
    .toBe('.input.aw-s-ab-cd::placeholder{color:#8fa59a}');
});

it('leaves what Lynx selects by itself, and takes out the selectors that count for nothing', () => {
  // Lynx leaves out a whole rule for one of them, and with it the others in the same list.
  const css = '.a:active { color: red; } .c:not(.d .f) > .e, .g { margin: 0; } .h::first-letter { color: red }';
  expect(toLynxCss(css)).toBe('.a:active{color:red}.g{margin:0}');
});

it("reads the safe area's sizes from the page's variables", () => {
  expect(toLynxCss('.bar{padding-top:env(safe-area-inset-top)}'))
    .toBe('.bar{padding-top:var(--auwla-safe-area-inset-top,0px)}');
  // Inside a calculation, and with a fallback, which a browser never uses for a name it knows.
  expect(toLynxCss('.bar{height:calc(50px + env(safe-area-inset-bottom, 20px))}'))
    .toBe('.bar{height:calc(50px + var(--auwla-safe-area-inset-bottom,0px))}');
  // Any other name is left as it is.
  expect(toLynxCss('.bar{top:env(titlebar-area-height,3px)}')).toBe('.bar{top:env(titlebar-area-height,3px)}');
});

it('takes out what blurs a backdrop, and says whose and how far', () => {
  const css = '.app .bar:where([data-aw-s-ab]), .cover { color: red; -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px) saturate(1.2); } .plain { color: blue; }';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe('.app .bar.aw-s-ab,.cover{color:red}.plain{color:blue}');
  expect(context.notes.hints).toEqual([{ classes: ['bar', 'aw-s-ab'], under: [['app']], blur: '12px' }, { classes: ['cover'], blur: '12px' }]);
});

it('knows how far a backdrop is blurred by a variable, in some windows alone, and where a rule takes it back', () => {
  const css = ':root{--far:20px}.bar{--own:blur(8px);backdrop-filter:var(--own,) var(--none,)}.top{backdrop-filter:saturate(2) blur(var(--far))}@media (min-width:600px){.bar{backdrop-filter:none}}.plain{backdrop-filter:blur(0)}';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).not.toContain('backdrop-filter');
  expect(context.notes.hints.map(({ classes, blur, media }) => [classes[0], blur, media])).toEqual([
    ['bar', '8px', undefined], ['top', '20px', undefined], ['bar', '', expect.stringContaining('600px')], ['plain', '', undefined],
  ]);
});

it("gives HTML's tags a class each, and an app's own classes more weight than those", () => {
  const css = 'h1 { margin: 0; } .card h2:first-child { color: red; } * { box-sizing: border-box; } input:checked { opacity: 1; }';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe(
    '.aw-h1{margin:0}'
      + '.card.card.card .aw-h2.aw-first-child.aw-first-child.aw-first-child{color:red}'
      + '.aw-html,*{box-sizing:border-box}'
      + '.aw-input.aw-checked.aw-checked.aw-checked{opacity:1}',
  );
  expect(context.notes.places).toEqual(['first-child']);
});

it('notes what a style says of how an element is built', () => {
  const css = '.list { overflow-y: auto; } .row span { display: inline-flex; } .pill { padding: 2px; } .plain { color: red; } .over { position: absolute; }';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.hints).toEqual([
    { classes: ['list'], scroll: 'y' },
    { classes: ['aw-span'], under: [['row']], display: 'inline-flex' },
    { classes: ['pill'], boxed: true, padTop: '2px', padBottom: '2px', padAbove: '2px', padBelow: '2px', padLeft: '2px', padRight: '2px' },
    { classes: ['over'], layered: true, apart: true },
  ]);
});

it('says a grid that only centers as a column, since Lynx makes a text as big as its cell', () => {
  expect(toLynxCss('.a { display: grid; place-items: center; }')).toBe('.a{display:flex;flex-direction:column;align-items:center;justify-content:center}');
  // One with columns is a grid.
  expect(toLynxCss('.a { display: grid; align-items: center; grid-template-columns: 1fr 1fr; }')).toBe('.a{display:grid;align-items:center;grid-template-columns:1fr 1fr}');
  // A small badge is as wide as what is in it, and not as what it stands in.
  expect(toLynxCss('.a { display: inline-grid; place-items: center; height: 18px; }'))
    .toBe('.a{height:18px;display:flex;flex-direction:column;align-items:center;justify-content:center}');
});

it('says a grid without columns as a stack, as Lynx has no room for the second line of a text in one', () => {
  const stack = 'display:flex;flex-direction:column}';
  expect(toLynxCss('.a{display:grid;gap:8px}')).toBe(`.a{gap:8px;${stack}`);
  expect(toLynxCss('.a{display:grid;min-height:0}')).toBe(`.a{min-height:0;${stack}`);
  // One with columns in the order of its children.
  expect(toLynxCss('.a{display:grid;grid-auto-flow:column}')).toBe('.a{display:grid;grid-auto-flow:column}');
  // Things over one another: in the grid that the selector names, or in any of the style's when it names none.
  expect(toLynxCss('.a{display:grid}.a>.b{grid-area:1/1}.c{display:grid}')).toBe(`.a{display:grid}.a>.b{grid-row-start:1;grid-column-start:1}.c{${stack}`);
  expect(toLynxCss('.a{display:grid}.b{grid-area:1/1}')).toContain('.a{display:grid}');
  // It is a row where another rule makes it a flexbox.
  expect(toLynxCss('.a{display:grid}@media (min-width:700px){.a{display:flex}}')).toBe(`.a{${stack}@media (min-width:700px){.a{display:flex;flex-direction:row}}`);
});

it('notes who asks for a place across such a stack', () => {
  const css = '.a{display:grid;justify-items:center}.b{display:grid;grid-template-columns:1fr 1fr}.c{justify-self:end}.d{align-self:center}.e{place-self:start stretch}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.hints.map(({ classes, stack, items, self, selfDown }) => ({ of: classes[0], stack, items, self, selfDown }))).toEqual([
    { of: 'a', stack: true, items: '', self: undefined, selfDown: undefined },
    { of: 'b', stack: undefined, items: undefined, self: undefined, selfDown: undefined },
    { of: 'c', stack: undefined, items: undefined, self: 'end', selfDown: undefined },
    { of: 'd', stack: undefined, items: undefined, self: undefined, selfDown: 'center' },
    { of: 'e', stack: undefined, items: undefined, self: 'stretch', selfDown: 'start' },
  ]);
});

/** What the notes say of the sides of each rule's boxes, by its first class. */
function sidesIn(css: string): Record<string, unknown> {
  const context = cssContext([css]);
  toLynxCss(css, context);
  return Object.fromEntries(context.notes.hints.map(({ classes, padLeft, padRight, edgeLeft, edgeRight, sidesWithin }) => (
    [classes[0]!, [padLeft, padRight, edgeLeft, edgeRight, sidesWithin]]
  )));
}

it('notes what a box has beside its width, for an app that puts one in the middle', () => {
  const css = ':root{--pad:0 18px;--gap:24px}.page{max-width:900px;margin:0 auto}'
    + '.a{padding:1px 2px 3px 4px}.b{padding:0 20px;padding-left:5px}.c{padding-inline:1px 2px}.d{padding:var(--pad)}.e{padding:0 calc(var(--gap) + 4px)}'
    + '.f{border:solid red}.g{border:0}.h{border-left:4px solid red}.i{border-width:1px 2px}.j{box-sizing:border-box}'
    + '.k{padding:0 max(16px,var(--gap))}.l{padding:0 max(16px,env(safe-area-inset-left))}';
  expect(sidesIn(css)).toMatchObject({
    a: ['4px', '2px', undefined, undefined, undefined],
    b: ['5px', '20px', undefined, undefined, undefined],
    c: ['1px', '2px', undefined, undefined, undefined],
    d: ['18px', '18px', undefined, undefined, undefined],
    e: ['(var(--gap) + 4px)', '(var(--gap) + 4px)', undefined, undefined, undefined],
    f: [undefined, undefined, '3px', '3px', undefined],
    g: [undefined, undefined, '0', '0', undefined],
    h: [undefined, undefined, '4px', undefined, undefined],
    i: [undefined, undefined, '2px', '2px', undefined],
    j: [undefined, undefined, undefined, undefined, true],
    // Lynx pads by the plain length of a `max()` that has a variable.
    k: ['16px', '16px', undefined, undefined, undefined],
    // But the page works out one with an edge of the safe area.
    l: ['var(--auwla-safe-area-inset-left-least-16,16px)', 'var(--auwla-safe-area-inset-left-least-16,16px)', undefined, undefined, undefined],
  });
});

it('notes what a box that scrolls has above and below, unless every box counts its padding in its size', () => {
  const css = ':root{--pad:4px}.list{overflow-y:auto}.a{padding:1px 2px 3px 4px}.b{padding:1px 2px}.c{padding-top:5px}.d{padding-bottom:6px}.e{padding-block:7px 8px}.f{padding:var(--pad)}.g{padding-inline:9px}';
  const upright = (text: string) => {
    const context = cssContext([text]);
    toLynxCss(text, context);
    return Object.fromEntries(context.notes.hints.map(({ classes, padAbove, padBelow }) => [classes[0]!, [padAbove, padBelow]]));
  };
  expect(upright(css)).toMatchObject({
    a: ['1px', '3px'], b: ['1px', '1px'], c: ['5px', undefined], d: [undefined, '6px'], e: ['7px', '8px'], f: ['var(--pad)', 'var(--pad)'], g: [undefined, undefined],
  });
  expect(upright(`*{box-sizing:border-box}${css}`)).not.toMatchObject({ a: ['1px', '3px'] });
});

it('has the page work out the most of a length and an edge of the safe area', () => {
  const translated = (value: string) => {
    const css = `:root{--gap:1rem}.a{top:${value}}`;
    const context = cssContext([css]);
    return [/\.a\{top:(.*)\}/.exec(toLynxCss(css, context))![1], ...(context.notes.insets ?? []).map(({ edge, least }) => `${edge} ${least}`)];
  };
  expect(translated('env(safe-area-inset-top)')).toEqual(['var(--auwla-safe-area-inset-top,0px)']);
  expect(translated('max(16px, env(safe-area-inset-top))')).toEqual(['var(--auwla-safe-area-inset-top-least-16,16px)', 'top 16']);
  expect(translated('max(env(safe-area-inset-bottom, 0px), var(--gap), 4px)')).toEqual(['var(--auwla-safe-area-inset-bottom-least-16,16px)', 'bottom 16']);
  expect(translated('calc(max(20px, env(safe-area-inset-top)) + 8px)')).toEqual(['calc(var(--auwla-safe-area-inset-top-least-20,20px) + 8px)', 'top 20']);
  expect(translated('max(20px, calc(env(safe-area-inset-top) + 8px))')).toEqual(['calc(var(--auwla-safe-area-inset-top-least-12,12px) + 8px)', 'top 12']);
  // The edge with more is always the most here.
  expect(translated('max(4px, env(safe-area-inset-top) + 8px)')).toEqual(['calc(var(--auwla-safe-area-inset-top,0px) + 8px)']);
});

it("translates the safe area in the app's own variables", () => {
  expect(toLynxCss(':root{--top: env(safe-area-inset-top);--side: max(12px, env(safe-area-inset-left))}'))
    .toBe(':root{--top:var(--auwla-safe-area-inset-top,0px);--side:var(--auwla-safe-area-inset-left-least-12,12px)}');
});

it('notes no sides where nothing is in the middle, or every box has its padding within its width', () => {
  const none = [undefined, undefined, undefined, undefined, undefined];
  expect(sidesIn('.a{padding:0 20px}').a).toEqual(none);
  expect(sidesIn('*,*::before{box-sizing:border-box}.page{margin:0 auto}.a{padding:0 20px}').a).toEqual(none);
});

it('takes rules out of the rules they are written in', () => {
  expect(flatCss('.card { color: red; h2 { margin: 0; } }').replace(/\s+/g, ' ').trim()).toBe('.card { color: red; } .card h2 { margin: 0; }');
});

it('makes ::before, ::after and ::backdrop classes of boxes of their own, and notes their content', () => {
  const css = ".card .dot::before{content:'' attr(data-n) 'x';width:4px}.on:checked::after{content:none}dialog.sheet::backdrop{color:red}*::before{color:blue}";
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe(
    '.card.card.card .dot--before.dot--before.dot--before{width:4px}.on--after.on--after.on--after.aw-checked--after.aw-checked--after.aw-checked--after{}'
      + '.aw-dialog--backdrop.sheet--backdrop.sheet--backdrop.sheet--backdrop{color:red}.aw-before{color:blue}',
  );
  expect(context.notes.generated).toEqual([
    { place: 'before', classes: ['dot'], under: [['card']], content: ['', { attribute: 'data-n' }, 'x'] },
    { place: 'after', classes: ['on', 'aw-checked'], content: null },
  ]);
});

it('mixes a variable\'s color anew wherever a theme sets the variable', () => {
  const css = ":root{--accent:#fff}:root[data-theme='dark']{--accent:#000;--other:1px}.bar{background:color-mix(in srgb, var(--accent) 50%, transparent)}";
  expect(toLynxCss(css, cssContext([css]))).toBe(
    ':root{--accent:#fff;--aw-mix-0:rgba(255, 255, 255, 0.5)}:root.aw-at-0{--accent:#000;--other:1px;--aw-mix-0:rgba(0, 0, 0, 0.5)}.bar{background:var(--aw-mix-0)}',
  );
});

it('gives a box with a ratio the width it fills its place with', () => {
  expect(toLynxCss('.tile{aspect-ratio:1}')).toBe('.tile{width:100%;aspect-ratio:1}');
  expect(toLynxCss('.photo{width:80px;aspect-ratio:1}')).toBe('.photo{width:80px;aspect-ratio:1}');
});

it('rewrites inline-flex, propagates cursor to text, and notes color and z-index hints', () => {
  const css = '.pill{display:inline-flex;cursor:pointer;color:white}.bar{z-index:2}';
  const context = cssContext([css]);
  const out = toLynxCss(css, context);
  expect(out).toContain('.pill{display:flex;cursor:pointer;color:white}');
  expect(out).toContain('.pill text{cursor:pointer}');
  expect(context.notes.hints).toEqual([
    { classes: ['pill'], display: 'inline-flex' },
    { classes: ['bar'], zIndex: true, level: 2 },
  ]);
  expect(context.notes.colors).toEqual([
    { classes: ['pill'], color: 'white' },
  ]);
});

it('rewrites width: min(100vw, calc(...)) with the bounded size as width so flexbox centers it', () => {
  expect(toLynxCss('.frame{width:min(100vw, calc(100dvh * 0.5625))}')).toBe(
    '.frame{width:calc(100vh*0.5625);max-width:100vw}',
  );
});

it('notes colors by their state, expands padding calc(), and rewrites outline + outline-offset as box-shadow', () => {
  const css = '.icon-button{color:#444}.icon-button:hover:not(:disabled){color:#111}.new{color:white !important}.rail{padding:calc(16px + env(safe-area-inset-top)) 0 16px}.swatch{outline:2.5px solid var(--swatch);outline-offset:2px}';
  const context = cssContext([css]);
  const out = toLynxCss(css, context);
  expect(out).toContain('padding-top:calc(16px + var(--auwla-safe-area-inset-top,0px))');
  expect(out).toContain('padding-right:0');
  expect(out).toContain('padding-bottom:16px');
  expect(out).toContain('padding-left:0');
  expect(out).toContain('--aw-ring:0 0 0 2px rgba(255, 255, 255, 0.85), 0 0 0 4.5px var(--swatch);box-shadow:var(--aw-ring)');
  expect(context.notes.colors).toEqual([
    { classes: ['icon-button'], color: '#444' },
    { classes: ['icon-button', 'aw-hover', 'aw-not-0'], color: '#111' },
    { classes: ['new'], color: 'white', important: true },
  ]);
});

it('notes what a rule says with !important apart from the rest of it', () => {
  const context = cssContext(['.a{}']);
  toLynxCss('.a{display:flex;flex-direction:column!important}.b{width:9px!important}.c{backdrop-filter:blur(4px)}', context);
  expect(context.notes.hints).toEqual([
    { classes: ['a'], display: 'flex' },
    { classes: ['a'], important: true, column: true },
    { classes: ['b'], important: true, wide: true, boxed: true },
    { classes: ['c'], blur: '4px' },
  ] as never);
});

it('rewrites padded solid inset box-shadow rings and overrides as crisp borders', () => {
  const css = '.ring-new,.ring-seen{padding:2.5px;box-shadow:inset 0 0 0 2.5px var(--accent)}.ring-seen{box-shadow:inset 0 0 0 2px var(--line-strong)}.input:focus{box-shadow:inset 0 0 0 1.5px var(--accent)}';
  const out = toLynxCss(css);
  expect(out).toContain('.ring-new,.ring-seen{padding:0px;border:2.5px solid var(--accent)}');
  expect(out).toContain('.ring-seen{border:2px solid var(--line-strong)}');
  // Unpadded focus rings stay as box-shadow so they do not shift layout on focus.
  expect(out).toContain('.input.aw-focus{box-shadow:inset 0 0 0 1.5px var(--accent)}');
});

it('keeps spaces after percentages before numbers', () => {
  const css = [
    '@keyframes shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}',
    '.pic{background-image:url("data:image/svg+xml,%3Csvg%20width=%27100%25%27");background-position:50% 0}',
  ].join('');
  const out = toLynxCss(css);
  expect(out).toContain('background-position:200% 0');
  expect(out).toContain('background-position:-200% 0');
  expect(out).toContain('background-position:50% 0');
  expect(out).toContain('url(data:image/svg+xml,%3Csvg%20width=%27100%25%27)');
});

it('says a grid of one column as a stack, and as a grid again where a wide window asks for more', () => {
  expect(toLynxCss('.a{display:grid;grid-template-columns:1fr;align-items:center}@media (min-width:700px){.a{grid-template-columns:1fr 1fr}}')).toBe(
    '.a{grid-template-columns:1fr;display:flex;flex-direction:column;align-items:stretch}'
      + '@media (min-width:700px){.a{grid-template-columns:1fr 1fr;display:grid;align-items:center}}',
  );
  // Also where the columns come with another class of the same element.
  expect(toLynxCss('.a{display:grid;grid-template-columns:1fr}.a.wide{grid-template-columns:1fr 1fr}')).toContain('.a.wide{grid-template-columns:1fr 1fr;display:grid;');
});

describe('a grid of one column that has a height', () => {
  /** The CSS, and what the notes say of the rows by each rule: its classes, and its window. */
  const rowsOf = (css: string) => {
    const context = cssContext([css]);
    const out = toLynxCss(css, context);
    const rows = context.notes.hints.flatMap(({ classes, media, rows, row }) => (
      rows === undefined && row === undefined ? [] : [[`${classes.join('.')}${media ?? ''}`, rows === false ? false : row ?? (rows as { tracks: unknown }).tracks]]
    ));
    return { out, rows: Object.fromEntries(rows) as Record<string, unknown>, notes: context.notes.hints };
  };
  const stack = 'display:flex;flex-direction:column;align-items:stretch';

  it('is a stack too, whose rows share the height', () => {
    expect(rowsOf('.a{height:100%;display:grid}')).toMatchObject({ out: `.a{height:100%;${stack}}`, rows: { a: ['grow'] } });
    expect(rowsOf('.a{display:grid;grid-template-columns:1fr;flex:1}').rows).toEqual({ a: ['grow'] });
    // `auto` takes what is in it where a `1fr` takes the rest, and the last is for the rows that come after.
    expect(rowsOf('.a{display:grid;grid-template-rows:auto minmax(0,1fr) auto}').rows).toEqual({ a: ['own', 'fill', 'own', 'own'] });
    expect(rowsOf('.a{display:grid;grid-template-rows:auto 1fr}').rows).toEqual({ a: ['own', 'grow', 'own'] });
    expect(rowsOf('.a{display:grid;grid-template-rows:auto auto;height:9px}').rows).toEqual({ a: ['grow', 'grow', 'grow'] });
    // Rows that stay together leave the rest.
    const { out, rows } = rowsOf('.a{display:grid;grid-template-columns:1fr;height:100%;align-content:start}');
    expect(rows).toEqual({ a: ['own'] });
    expect(out).toContain('justify-content:start');
  });

  it('gives a row its own height with a class', () => {
    const { out, rows } = rowsOf('.a{display:grid;height:100%;grid-template-rows:56px 1fr calc(2rem + 1px)}');
    expect(rows).toEqual({ a: ['aw-tall-56px', 'grow', 'aw-tall-calc_282rem_20_2b_201px_29', 'own'] });
    expect(out).toContain(`${'.aw-tall-56px'.repeat(8)}{flex:0 0 56px}`);
  });

  it('notes the rows for the windows where it is one', () => {
    const shell = '.shell{display:grid;height:100%;grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) auto}.page{grid-row:1}.rail{grid-row:2}'
      + '@media (min-width:760px){.shell{grid-template-columns:76px 1fr;grid-template-rows:1fr}.page{grid-column:2}.rail{grid-column:1;grid-row:1}}';
    const { out, rows } = rowsOf(shell);
    expect(out).toContain('grid-template-rows:1fr;display:grid;');
    expect(rows).toEqual({ 'shell': ['fill', 'own', 'own'], 'page': 1, 'rail': 2, 'shell(min-width:760px)': false, 'rail(min-width:760px)': 1 });
    // Written for wide windows first.
    expect(rowsOf('.a{display:grid;height:100%;grid-template-columns:1fr 1fr;grid-template-rows:auto 1fr}@media (max-width:700px){.a{grid-template-columns:1fr}}').rows)
      .toEqual({ 'a': false, 'a(max-width:700px)': ['own', 'grow', 'own'] });
    // By a rule of its own.
    expect(rowsOf('.a{display:grid;grid-template-columns:1fr}@media (min-height:500px){.a{grid-template-rows:auto 1fr}}').rows)
      .toEqual({ 'a': ['grow'], 'a(min-height:500px)': ['own', 'grow', 'own'] });
  });

  it('knows the columns and rows that a class of their own gives', () => {
    const tracksOf = (css: string) => rowsOf(css).notes.flatMap(({ classes, tracks }) => (tracks === undefined ? [] : [[classes[0], tracks]]));
    // The page finds both on one element. No rule says so.
    const bars = '.panel{display:grid;height:100%}.bars{grid-template-rows:auto 1fr}';
    expect(rowsOf(bars).rows).toEqual({ panel: ['grow'] });
    expect(tracksOf(bars)).toEqual([['bars', ['own', 'grow', 'own']]]);
    // What no column of flexbox does makes it a grid again.
    for (const own of ['grid-template-columns:1fr 1fr', 'grid-template-rows:1fr 2fr', 'grid-auto-flow:column']) {
      const { out } = rowsOf(`.panel{display:grid}.own{${own}}`);
      expect(out).toContain('.panel{display:flex');
      expect(out).toMatch(/\.own\{[^}]*display:grid/);
    }
    expect(rowsOf('.panel{display:grid}.own{grid-template-columns:1fr}').out).toContain('.own{grid-template-columns:1fr}');
  });

  it('stays a grid where a column of flexbox is not the same', () => {
    const isGrid = (css: string) => /\.a\{[^}]*display:grid/.test(rowsOf(css).out) && !('a' in rowsOf(css).rows);
    const grids = [
      // Two that share, one in a variable, and one between two sizes.
      '.a{display:grid;height:100%;grid-template-rows:1fr 2fr}',
      '.a{display:grid;height:100%;grid-template-rows:var(--bar) 1fr}',
      '.a{display:grid;height:100%;grid-template-rows:minmax(100px,auto) 1fr}',
      '.a{display:grid;height:100%;grid-auto-rows:1fr}',
      '.a{display:grid;height:100%;grid-template-columns:1fr;grid-template-areas:"x" "y"}',
      // Things over one another, in more than one row, or perhaps in the same.
      '.a{display:grid;height:100%}.a>.b{grid-area:1/1}',
      '.a{display:grid;height:100%}.b{grid-area:1/1}',
      '.a{display:grid;height:100%}.a>*{grid-row:1}',
      '.a{display:grid;height:100%}.b{grid-row:1/3}',
      '.a{display:grid;height:100%}.b{grid-row:1}.c{grid-row:1}',
    ];
    expect(grids.filter((css) => !isGrid(css))).toEqual([]);
    // Said of the children of another grid.
    expect(rowsOf('.a{display:grid;height:100%}.b>.c{grid-area:1/1}').rows).toEqual({ a: ['grow'] });
  });
});

it('writes out what :is() chooses between', () => {
  expect(toLynxCss('.a :is(.b .c,.d).e{top:0}')).toBe('.a .b .c.e,.b .a .c.e,.a .d.e{top:0}');
});

it('lets a size grow with the window as clamp() does', () => {
  expect(toLynxCss('.a{font-size:calc(clamp(2rem,5vw,4rem)*var(--s))}')).toBe(
    '.a{font-size:calc(2rem*var(--s))}@media (min-width:640px){.a{font-size:calc(5vw*var(--s))}}@media (min-width:1280px){.a{font-size:calc(4rem*var(--s))}}',
  );
});

it('lets a size in a variable grow, and one that begins with a fixed part', () => {
  expect(toLynxCss(':root{--t:clamp(2.1rem, 1.6rem + 2vw, 3rem)}')).toBe(
    ':root{--t:2.1rem}@media (min-width:400px){:root{--t:calc(1.6rem + 2vw)}}@media (min-width:1120px){:root{--t:3rem}}',
  );
  expect(toLynxCss('.a{padding:0 max(1rem, (100vw - 1000px) / 2)}')).toBe(
    '.a{padding:0 1rem}@media (min-width:1032px){.a{padding-top:0;padding-right:calc((100vw - 1000px)/2);padding-bottom:0;padding-left:calc((100vw - 1000px)/2)}}',
  );
  // Two in one declaration, each with its own turns.
  expect(toLynxCss('.a{gap:min(5vw, 20px) min(10vw, 20px)}')).toBe(
    '.a{gap:5vw 10vw}@media (min-width:200px){.a{gap:5vw 20px}}@media (min-width:400px){.a{gap:20px 20px}}',
  );
  // A part of the box around is a part of the window at most.
  expect(toLynxCss('.a{max-width:min(80%, 32rem)}')).toBe('.a{max-width:80%}@media (min-width:640px){.a{max-width:32rem}}');
  // Within a `@media`, and an animation, which has no windows.
  expect(toLynxCss('@media (min-width:500px){.a{top:min(10vw, 80px)}}')).toBe(
    '@media (min-width:500px){.a{top:10vw}}@media (min-width:500px) and (min-width:800px){.a{top:80px}}',
  );
  expect(toLynxCss('@keyframes k{to{top:clamp(1px, 2vw, 9px)}}')).not.toContain('clamp');
});

it('puts a rule back together that a value for wide windows broke in pieces', () => {
  const written = '.a{display:grid;grid-template-columns:1fr;@media (min-width:960px){grid-template-columns:1fr 1fr}align-items:start;'
    + 'padding:10px;@media (min-width:960px){padding:20px}gap:4px}';
  expect(toLynxCss(flatCss(written))).toBe(
    '.a{grid-template-columns:1fr;padding:10px;gap:4px;display:flex;flex-direction:column;align-items:stretch}'
      + '@media (width>=960px){.a{grid-template-columns:1fr 1fr;padding:20px;display:grid;align-items:start}}',
  );
  // What a rule between the two says something of has to stay behind it.
  expect(toLynxCss('.a{color:red;top:0}.b{color:blue}.a{color:green;left:0}')).toBe('.a{color:red;top:0;left:0}.b{color:blue}.a{color:green}');
  expect(toLynxCss('.a{top:0}.b{margin-left:1px}.a{margin:2px}')).toBe('.a{top:0}.b{margin-left:1px}.a{margin:2px}');
  expect(toLynxCss('.a{top:0}.b{all:unset}.a{color:red}')).toContain('.b{all:unset}.a{color:red}');
});

it('has the children of a stack fill it, whichever rule places them in the grid of a wide window', () => {
  const wide = '@media (min-width:960px){.a{grid-template-columns:1fr 1fr;display:grid;align-items:center}}';
  // The rule that makes it a grid is for others too.
  expect(toLynxCss('.a,.b{display:grid;gap:1px}.a{grid-template-columns:1fr;align-items:center}@media (min-width:960px){.a{grid-template-columns:1fr 1fr}}'))
    .toBe(`.a,.b{display:grid;gap:1px}.a{grid-template-columns:1fr;display:flex;flex-direction:column;align-items:stretch}${wide}`);
  // Nothing is said of the columns until the window is wide.
  expect(toLynxCss('.a{display:grid;align-items:center}@media (min-width:960px){.a{grid-template-columns:1fr 1fr}}'))
    .toBe(`.a{display:flex;flex-direction:column;align-items:stretch}${wide}`);
  // Said in a `@media` of its own: gone where it is a stack, and kept where it is a grid.
  const placed = (from: number) => `.a{display:grid;grid-template-columns:1fr}@media (min-width:900px){.a{grid-template-columns:1fr 1fr}}@media (min-width:${from}px){.a{align-items:end}}`;
  expect(toLynxCss(placed(500))).not.toContain('align-items:end');
  expect(toLynxCss(placed(1000))).toContain('@media (min-width:1000px){.a{align-items:end}}');
});

it("keeps a button's quiet kind over the plain one, whose color is a variable", () => {
  const css = ':root{--surface:#fff}.btn{background:var(--surface)}.quiet{background:transparent}';
  expect(toLynxCss(css)).toBe(':root{--surface:#fff}.btn{background-color:var(--surface);background-image:none}.quiet{background:transparent}');
  expect(toLynxCss('.a{margin:0 var(--b) !important}')).toContain('margin-right:var(--b)!important');
});

it('gives a margin below zero side by side', () => {
  expect(toLynxCss('.a{margin:0 -20px 56px}')).toBe('.a{margin-top:0;margin-right:-20px;margin-bottom:56px;margin-left:-20px}');
  expect(toLynxCss('.a{margin:0 20px}')).toBe('.a{margin:0 20px}');
});

it('has the page count the columns of a grid that takes as many as fit', () => {
  const css = '.a{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(84px,1fr))}';
  const context = cssContext([css]);
  expect(toLynxCss(css, context)).toBe('.a{display:grid;gap:10px;grid-template-columns:repeat(1,1fr)}');
  expect(context.notes.hints).toEqual([{ classes: ['a'], display: 'flex', grid: true, gap: 10, columns: { least: 84 } }]);
});

it('gives a box with a ratio its width where it is moved a little too', () => {
  expect(toLynxCss('.a{position:relative;aspect-ratio:4/3}')).toBe('.a{width:100%;position:relative;aspect-ratio:4/3}');
  expect(toLynxCss('.a{position:absolute;aspect-ratio:4/3}')).toBe('.a{position:absolute;aspect-ratio:4/3}');
});

it('takes the ring of an outline away again where another rule says there is none', () => {
  const out = toLynxCss('input:focus-visible{outline:2px solid red;outline-offset:2px}.search input{outline:none}');
  expect(out).toContain('--aw-ring:0 0 0 2px rgba(255, 255, 255, 0.85), 0 0 0 4px red;box-shadow:var(--aw-ring)');
  expect(out).toContain('outline:0px solid transparent;--aw-ring:0 0 0 0px transparent');
  // An app without such rings has nothing to take away.
  expect(toLynxCss('.a{outline:none}')).toBe('.a{outline:0px solid transparent}');
});

it("asks for Lynx's sticky only where it works, and gives the element a level", () => {
  expect(toLynxCss('.a{position:sticky;top:0}')).toBe('.a{position:var(--aw-sticky, relative);top:0;z-index:1}');
  expect(toLynxCss('.a{position:sticky;z-index:auto}')).toBe('.a{position:var(--aw-sticky, relative);z-index:1}');
  // One that has its own keeps it, also from another rule.
  expect(toLynxCss('.a{position:sticky;z-index:40}')).toBe('.a{position:var(--aw-sticky, relative);z-index:40}');
  expect(toLynxCss('.a{z-index:40}.a.b{position:sticky}')).toBe('.a{z-index:40}.a.b{position:var(--aw-sticky, relative)}');
});

it('says each part of a `font` by itself, as Lynx has none', () => {
  expect(toLynxCss('.a{font:italic 700 2rem/1.1 Syne, serif}'))
    .toBe('.a{font-style:italic;font-weight:700;font-size:2rem;line-height:1.1;font-family:Syne,serif,"Times New Roman","Liberation Serif"}');
  expect(toLynxCss('.a{font:14px "Plus Jakarta Sans"}'))
    .toBe('.a{font-style:normal;font-weight:normal;font-size:14px;font-family:"Plus Jakarta Sans"}');
  // Lynx would look for a font with the name "inherit".
  expect(toLynxCss('.a{font:inherit;font-family:inherit;color:red}')).toBe('.a{color:red}');
});

it('names only the font the app brings, not those a browser has instead', () => {
  const css = ':root{--body:"Plus Jakarta Sans",sans-serif}.a{font-family:Syne,serif}.b{font-family:Georgia,serif}';
  const out = toLynxCss(css, cssContext([css], ['Plus Jakarta Sans', 'Syne']));
  expect(out).toContain('--body:"Plus Jakarta Sans"');
  expect(out).not.toContain('sans-serif');
  expect(out).toContain('.a{font-family:"Syne"}');
  expect(out).toContain('.b{font-family:Georgia,serif,"Times New Roman","Liberation Serif"}');
});

it('asks a font the app brings for the weight itself', () => {
  const css = '.a{font-weight:500}.b{font-weight:bold}';
  expect(toLynxCss(css, cssContext([css], ['Syne'])))
    .toBe('.a{font-variation-settings:"wght"500;font-weight:500}.b{font-variation-settings:"wght"700;font-weight:bold}');
  expect(toLynxCss(css)).toBe('.a{font-weight:500}.b{font-weight:bold}');
});

it('takes back what a smaller window has: `inline`, `none` and `auto`', () => {
  expect(toLynxCss('.a{display:inline}')).toBe('.a{display:linear}');
  expect(toLynxCss('.a{max-width:none}')).toBe('.a{max-width:10000000px}');
  expect(toLynxCss('.a{max-width:50ch}')).toBe('.a{max-width:30em}');
});

it('has a box that moves in some state be a layer always', () => {
  // Or a text field with a `z-index` in it would be moved to another place as it gets the focus, and lose the keyboard.
  const steady = 'transform:var(--aw-steady, none)';
  expect(toLynxCss('.a{color:red}.a.on{transform:scale(2)}')).toBe(`.a{${steady};color:red}.a.on{transform:scale(2)}`);
  expect(toLynxCss('.a{color:red}.a.on{opacity:.5}')).toContain(steady);
  expect(toLynxCss('.a{transform:scale(1)}.a.on{transform:scale(2)}')).not.toContain(steady);
  expect(toLynxCss('.a{color:red}.a.on{color:blue}')).not.toContain(steady);
});

it('has a box that something around it makes a layer be one always too', () => {
  const steady = 'transform:var(--aw-steady, none)';
  // A page that fades while the next one loads. What has a `z-index` in it did not fade with it.
  expect(toLynxCss('#main{color:red}html[data-navigating] #main{opacity:.7}')).toMatch(/^[^{]*aw-id-\d+\{transform:var\(--aw-steady, none\);color:red\}/);
  expect(toLynxCss('.menu .panel{color:red}.menu.open .panel{transform:scale(1)}')).toBe(`.menu .panel{${steady};color:red}.menu.open .panel{transform:scale(1)}`);
  // One without a rule of its own gets one, once.
  expect(toLynxCss('html[data-navigating] main{opacity:.7}')).toBe(`.aw-main{${steady}}page.aw-at-0.aw-at-0.aw-at-0 .aw-main{opacity:.7}`);
  // Not all of a tag, and not a box that only stands somewhere: that is no state.
  expect(toLynxCss('.menu.open p{opacity:.7}')).not.toContain(steady);
  expect(toLynxCss('.hero .photo{opacity:.7}')).toBe('.hero .photo{opacity:.7}');
});

it('notes what is a layer for an app where something stays in the window as the page scrolls', () => {
  const layers = (css: string) => {
    const context = cssContext([css]);
    toLynxCss(css, context);
    return context.notes.hints.filter(({ layer }) => layer !== undefined).map(({ classes, layer }) => [classes.join('.'), layer]);
  };
  expect(layers('.bar{position:sticky}.a.on{opacity:.5}.a.off{opacity:1}')).toEqual([['a.on', true], ['a.off', false]]);
  expect(layers('.add{position:fixed}.b{opacity:1}.a{transform:scale(2)}')).toEqual([['a', true]]);
  expect(layers('.a{opacity:.5}')).toEqual([]);
});

it('selects by a class what stands after another element, as Lynx never looks at it again', () => {
  const css = 'input:checked + .chip{color:red}.a.on ~ .b{color:blue}.a:not(.x) + .b + .c{margin:0}';
  const context = cssContext([css]);
  const out = toLynxCss(css, context);
  expect(out).not.toMatch(/[+~]/);
  expect(context.notes.siblings).toEqual([
    { needs: ['aw-input', 'aw-checked'], anywhere: false, className: 'aw-next-0' },
    { needs: ['a', 'on'], anywhere: true, className: 'aw-next-1' },
    { needs: ['a', 'aw-not-0'], anywhere: false, className: 'aw-next-2' },
    { needs: ['aw-next-2', 'b'], anywhere: false, className: 'aw-next-3' },
  ]);
  // Two rules that ask for the same share a class.
  const same = '.a + .b{color:red}.a + .c{color:blue}';
  expect(toLynxCss(same)).toBe('.aw-next-0.b{color:red}.aw-next-0.c{color:blue}');
});

it('selects an id by a class with the weight of one, which the page gives', () => {
  const css = '#cart{color:red}#cart.open{display:block}.a.b.c{color:blue}';
  const context = cssContext([css]);
  const out = toLynxCss(css, context);
  expect(out).not.toContain('#');
  expect(context.notes.attributes).toEqual([{ name: 'id', value: 'cart', className: 'aw-id-0' }]);
  // More than any list of classes a style has, and noted once all the same.
  expect(out.slice(0, out.indexOf('{')).split('.').length - 1).toBe(12);
  expect(context.notes.hints).toEqual([{ classes: ['aw-id-0', 'open'], weight: 39, display: 'block' }]);
});

it('knows widths from heights, so that a keyboard is not taken for a narrower window', () => {
  const css = '@media (width >= 640px){.a{color:red}}@media (max-height: 30em) and (min-width: 900px){.a{color:blue}}';
  const context = cssContext([css]);
  toLynxCss(css, context);
  expect(context.notes.breakpoints).toEqual([{ of: 'width', at: 640 }, { of: 'height', at: 480 }, { of: 'width', at: 900 }]);
  setStyleNotes(context.notes);
  // A phone of 393 by 851 as its keyboard opens, past 640 but not in its width.
  expect(stylesDiffer({ width: 393, height: 851 }, { width: 393, height: 520 })).toBe(false);
  expect(stylesDiffer({ width: 393, height: 851 }, { width: 393, height: 470 })).toBe(true);
  expect(stylesDiffer({ width: 630, height: 700 }, { width: 650, height: 700 })).toBe(true);
  setStyleNotes(undefined);
});

it('notes the classes that give an element a color or a font of its own, and those that give one to what is in it', () => {
  const inherited = (css: string) => {
    const context = cssContext([css]);
    toLynxCss(css, context);
    return context.notes.inherited;
  };
  // Not the class of its component or of its tag, which an element always has.
  expect(inherited('.tool:where([data-aw-s-ab-cd]).active{color:white}p.big{font-size:2rem}'))
    .toEqual({ own: ['tool', 'active', 'big'], within: [] });
  expect(inherited('.card.on .label{font-weight:700}.a:not(.b){letter-spacing:1px}'))
    .toEqual({ own: ['label', 'a', 'aw-not-0'], within: ['card', 'on'] });
  // By each part of a `font`, as Lynx has no such property.
  expect(inherited('.title{font:700 2rem/1.1 Syne}')).toEqual({ own: ['title'], within: [] });
  expect(inherited('.wide{width:9px;background:red}')).toEqual({ own: [], within: [] });
});

it('notes the classes by which an element changes the styles of those in it', () => {
  const around = (css: string) => {
    const context = cssContext([css]);
    toLynxCss(css, context);
    return context.notes.around;
  };
  expect(around('.dark .card{color:red}.app.wide > main .row p{color:red}')).toEqual(['dark', 'app', 'wide', 'row']);
  // A variable counts for all within, so whoever sets one does so too, and the page itself.
  expect(around('.brand{--accent:teal}:root[data-theme="dark"]{--paper:black}')).toEqual(['brand', 'aw-at-0']);
  expect(around(':root:not(.light) .card{color:red}')).toEqual(['aw-not-0']);
  expect(around('.menu.open{color:red}.menu:hover{color:blue}div p{color:red}')).toEqual([]);
});

it('has a box with a shadow in some state be a view of its own always', () => {
  expect(toLynxCss('.a{color:red}.a.on{box-shadow:0 0 1px red}')).toBe('.a{transform-origin:50% 50%;color:red}.a.on{box-shadow:0 0 1px red}');
  expect(toLynxCss('.a{box-shadow:none}.a.on{box-shadow:0 0 1px red}')).not.toContain('transform-origin');
  expect(toLynxCss('.a{color:red}.a.on{box-shadow:0 0 1px red;transform:scale(2)}')).not.toContain('transform-origin');
});
