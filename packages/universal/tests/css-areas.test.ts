/** Grids whose places have names, said with numbers (`src/css/css-areas.ts`). Lynx passes over the names. */
import { expect, it } from 'bun:test';
import { cssContext, flatCss, toLynxCss } from '../src/css/lynx-css.ts';

const native = (css: string) => toLynxCss(flatCss(css));
/** The four sides of a place, as they are written: from row, from column, to row, to column. */
const at = (row: string | number, column: string | number, toRow: string | number, toColumn: string | number) => (
  `grid-row-start:${row};grid-column-start:${column};grid-row-end:${toRow};grid-column-end:${toColumn}`
);

it('places an element by the number of its area, and in a wide window where the grid has it then', () => {
  const css = native(`
    .row {
      display: grid;
      grid-template-columns: 56px 1fr auto;
      grid-template-areas: "thumb main tools" "stock stock stock";
      @media (width >= 900px) {
        grid-template-columns: 56px 1fr auto auto;
        grid-template-areas: "thumb main stock tools";
      }
    }
    .thumb { grid-area: thumb; }
    .stock { grid-area: stock; color: red; }
  `);

  expect(css).not.toContain('areas');
  // At one place in both.
  expect(css).toContain(`.thumb{${at(1, 1, 2, 2)}}.stock{`);
  expect(css).toContain(`.stock{color:red;${at(2, 1, 3, 4)}}@media (width>=900px){.stock{${at(1, 3, 2, 4)}}}`);
});

it('reads the areas of a grid-template, with its rows and its columns', () => {
  const css = native('.a { display: grid; grid-template: "h h" 40px "m s" 1fr / 200px 1fr; } .h { grid-area: h; } .m { grid-row: m; grid-column: m-start / s-end; }');
  expect(css).toBe(`.a{grid-template-rows:40px 1fr;grid-template-columns:200px 1fr;display:grid}.h{${at(1, 1, 2, 3)}}.m{${at(2, 1, 3, 3)}}`);

  expect(native('.a { grid: auto-flow / 1fr 1fr; }')).toContain('grid-template-columns:1fr 1fr');
  // `none` would leave Lynx with the columns of the rule before.
  expect(native('.a { grid-template-columns: none; }')).toBe('.a{grid-template-columns:auto}');
});

it('takes the names out of the columns, which Lynx would pass over whole', () => {
  const css = native(`
    .page { display: grid; grid-template-columns: [full-start] 1fr [main-start] minmax(0, 600px) [main-end] 1fr [full-end]; }
    .page p { grid-column: main; }
    .wide { grid-column: full; }
  `);
  expect(css).toContain('grid-template-columns:1fr minmax(0,600px) 1fr');
  expect(css).toContain('grid-column-start:2;grid-column-end:3');
  expect(css).toContain('grid-column-start:1;grid-column-end:4');
  expect(native('.a { grid-template-columns: repeat(2, [c] 1fr) [last] 3px; } .b { grid-column-start: last; }')).toContain('.b{grid-column-start:3}');
});

it('tells grids that share a name apart by which of them the element is in', () => {
  const css = native(`
    .a { display: grid; grid-template-areas: "x y"; }
    .a.tall { grid-template-areas: "x" "y"; }
    .b { display: grid; grid-template-areas: "y x"; }
    @media (width >= 500px) { .y { grid-area: y; } }
  `);
  expect(css).toContain(`@media (width>=500px){.y{${at(1, 2, 2, 3)}}}`);
  expect(css).toContain(`@media (width>=500px){.a.tall>.y{${at(2, 1, 3, 2)}}}`);
  expect(css).toContain(`@media (width>=500px){.b>.y{${at(1, 1, 2, 2)}}}`);
});

it('finds the grid in another file, and leaves an element without one to its place in the order', () => {
  const files = ['.shell:where([data-aw-s-1]) { display: grid; grid-template-areas: "side main"; }', '.m:where([data-aw-s-2]) { grid-area: main; }'];
  const context = cssContext(files);
  expect(toLynxCss(files[1]!, context)).toBe(`.m.aw-s-2{${at(1, 2, 2, 3)}}`);

  expect(native('.a { grid-row: 2; grid-column: nowhere; }')).toBe(`.a{${at(2, 'auto', 'auto', 'auto')}}`);
});

it('leaves a place with numbers alone', () => {
  expect(native('.a { grid-column: 1 / -1; }')).toBe('.a{grid-column:1/-1}');
});
