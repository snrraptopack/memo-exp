/**
 * Route modules (`route-modules.ts`): a module of several lazy route pages is printed once per
 * page in a production browser build, each copy with its own page and what that page uses.
 * Behaviour in a browser is in `tests/cases/routes.test.ts`; a real Vite build's chunks in
 * `packages/vite/tests/next-plugin.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModulesDetailed } from '../../pipeline';
import type { CompileModulesOptions } from '../../options';

const CLIENT: CompileModulesOptions = { routedEnvironment: 'client' };

const APP = `import { Board, Editor } from './Pages';
  export function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }`;

/** A module of two route pages, each showing a component of its own. */
const PAGES = `import { BoardTable } from './BoardTable';
  import { EditorForm } from './EditorForm';
  const TITLE = 'Desk';
  function heading(text) { return TITLE + ': ' + text; }
  export function Board() { return <section><h1>{heading('Board')}</h1><BoardTable /></section>; }
  export function Editor() { return <section><h1>{heading('Editor')}</h1><EditorForm /></section>; }`;

const PARTS = {
  './BoardTable.tsx': 'export function BoardTable() { return <table>BoardTableMarker</table>; }',
  './EditorForm.tsx': 'export function EditorForm() { return <form>EditorFormMarker</form>; }',
};

function compile(pages: string, options: CompileModulesOptions = CLIENT, app = APP) {
  return compileModulesDetailed({ './App.tsx': app, './Pages.tsx': pages, ...PARTS }, options);
}

describe('a module of several route pages', () => {
  it('is printed once per page, each with only what its page uses', () => {
    const { output } = compile(PAGES);
    const board = output['./Pages.aw-Board.tsx']!;
    const editor = output['./Pages.aw-Editor.tsx']!;
    expect(board).toContain('export function Board(');
    expect(board).not.toContain('function Editor(');
    expect(board).toMatch(/from ['"]\.\/BoardTable(\.tsx)?['"]/);
    expect(board).not.toMatch(/EditorForm/);
    expect(editor).toContain('export function Editor(');
    expect(editor).not.toMatch(/BoardTable/);
  });

  it('leaves out of a page what it imports by alias for the other page', () => {
    // From the specifier alone, `~/EditorForm` looked like a package's, and every copy kept it.
    const pages = PAGES.replace("from './BoardTable'", "from '~/BoardTable'").replace("from './EditorForm'", "from '~/EditorForm'");
    const resolveImport = (specifier: string) => specifier.startsWith('~/') ? `./${specifier.slice(2)}.tsx` : undefined;
    const { output } = compile(pages, { ...CLIENT, resolveImport });
    expect(output['./Pages.aw-Board.tsx']).toMatch(/BoardTable/);
    expect(output['./Pages.aw-Board.tsx']).not.toMatch(/EditorForm/);
    expect(output['./Pages.aw-Editor.tsx']).not.toMatch(/BoardTable/);
  });

  it("loads each route's own module, under the module's own key", () => {
    const { output, routeComponents } = compile(PAGES);
    const app = output['./App.tsx']!;
    expect(app).toContain('componentKey: "./Pages.tsx#Board", moduleLoader: () => import("./Pages.aw-Board.tsx").then((m) => [m["Board"]]) }');
    expect(app).toContain('componentKey: "./Pages.tsx#Editor", moduleLoader: () => import("./Pages.aw-Editor.tsx").then((m) => [m["Editor"]]) }');
    expect(routeComponents).toEqual({ './Pages.tsx#Board': './Pages.aw-Board.tsx', './Pages.tsx#Editor': './Pages.aw-Editor.tsx' });
  });

  it('prints what several pages use once, in a shared module both import, so it is one object', () => {
    // A copy of `heading` in each page would give a registry or a cache keyed by it two functions.
    const { output } = compile(PAGES);
    const shared = output['./Pages.aw-0shared.tsx']!;
    expect(shared).toContain('function heading(');
    expect(shared).toContain("const TITLE = 'Desk';");
    expect(shared).toContain('export { heading };');
    for (const page of ['./Pages.aw-Board.tsx', './Pages.aw-Editor.tsx']) {
      expect(output[page]).toContain('import { heading } from "./Pages.aw-0shared.tsx";');
      expect(output[page]).not.toContain('function heading(');
    }
  });

  it('shares a page that renders another page, which its own module re-exports', () => {
    const { output } = compile(PAGES.replace('<BoardTable /></section>', '<BoardTable /><Editor /></section>'));
    expect(output['./Pages.aw-0shared.tsx']).toContain('function Editor(');
    expect(output['./Pages.aw-0shared.tsx']).toContain('_MD.defineComponent(Editor, "./Pages.tsx#Editor");');
    expect(output['./Pages.aw-Board.tsx']).toContain('import { heading, Editor } from "./Pages.aw-0shared.tsx";');
    expect(output['./Pages.aw-Board.tsx']).not.toContain('defineComponent(Editor');
    expect(output['./Pages.aw-Editor.tsx']).toBe('import { Editor } from "./Pages.aw-0shared.tsx";\nexport { Editor };');
  });

  it("keeps the router's reader in the page that shows a nested lazy route, and that route's module out of the others", () => {
    const pages = PAGES.replace('<EditorForm /></section>', '<EditorForm /><Child route="/edit/nested" /></section>');
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': `import { Child } from './Child';\n${pages}`, ...PARTS,
      './Child.tsx': 'export function Child() { return <p>ChildMarker</p>; }',
    }, CLIENT);
    const editor = output['./Pages.aw-Editor.tsx']!;
    const reader = /import \{[^}]*readRouteComponent as (\$\w+)[^}]*\} from/.exec(editor)?.[1];
    expect(reader).toBeDefined();
    expect(editor).toContain(`${reader}("./Child.tsx#Child")`);
    // The root's route table loads it.
    expect(output['./App.tsx']).toContain('import("./Child.tsx")');
    expect(editor).not.toMatch(/import (\{ Child \} from )?['"]\.\/Child/);
    // The board never shows the child: loading its module with the board would run it early.
    expect(output['./Pages.aw-Board.tsx']).not.toMatch(/\bChild\b/);
  });

  it('prints no shared module when the pages share no function', () => {
    const { output } = compile(PAGES.replace(/heading\('(Board|Editor)'\)/g, "'$1'"));
    expect(output['./Pages.aw-0shared.tsx']).toBeUndefined();
  });

  it('still loads first a module that does something as it loads, though its page reads nothing of it', () => {
    // `./Init` registers when it loads. The module ran it before either page rendered.
    const pages = `import { start } from './Init';\nimport type { Shape } from './Shape';\n${PAGES}`
      .replace("heading('Editor')", "heading('Editor' + start())");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './Init.tsx': "export const started: string[] = [];\nstarted.push('init');\nexport function start() { return ''; }",
      './Shape.tsx': 'export interface Shape { readonly name: string }\nconsole.log("never loaded");',
    }, CLIENT);
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board).toMatch(/import ['"]\.\/Init['"];/);
    expect(output['./Pages.aw-Editor.tsx']).toMatch(/import \{ start \} from ['"]\.\/Init['"];/);
    // A type import never loaded the module; an import of a module that does nothing goes.
    expect(board).not.toContain('Shape');
    expect(board).not.toContain('EditorForm');
  });

  it('still loads first a module whose types alone a page reads, which a TypeScript build would erase', () => {
    // `import { Shape } from './Init'` alone would go with the build's erasure, and `./Init` with it.
    const { output } = compileModulesDetailed({
      './App.tsx': APP, ...PARTS,
      './Pages.tsx': "import { Shape, start } from './Init';\nexport function Board(): Shape { return <p>B</p> as Shape; }\nexport function Editor() { return <p>{start()}</p>; }",
      './Init.tsx': "export type Shape = unknown;\nconsole.log('init');\nexport function start() { return ''; }",
    }, CLIENT);
    expect(output['./Pages.aw-Board.tsx']).toMatch(/import ['"]\.\/Init['"];/);
    expect(output['./Pages.aw-Editor.tsx']).toMatch(/import \{ start \} from ['"]\.\/Init['"];/);
  });

  it('still loads first a module that may run code as it loads, as `load-effects.test.ts` decides', () => {
    // Reading `config.flag` runs its getter.
    const pages = `import { flag } from './flags';\n${PAGES}`.replace("heading('Editor')", "heading('Editor' + String(flag))");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './config.tsx': 'export const config = { get flag() { return 1; } };',
      './flags.tsx': "import { config } from './config';\nexport const flag = config.flag;",
    }, CLIENT);
    expect(output['./Pages.aw-Board.tsx']).toMatch(/import ['"]\.\/flags['"];/);
  });

  it("keeps a package's import without names in a page that reads nothing of it", () => {
    // A package may do anything as it loads; the module loaded it before either page rendered.
    const pages = `import { format } from 'date-fns';\n${PAGES}`.replace("heading('Editor')", "heading('Editor' + format(0))");
    const { output } = compile(pages);
    expect(output['./Pages.aw-Board.tsx']).toMatch(/import ['"]date-fns['"];/);
    expect(output['./Pages.aw-Editor.tsx']).toMatch(/import \{ format \} from ['"]date-fns['"];/);
  });

  it('still loads first a module it re-exports, which loaded with it whatever a page used', () => {
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': `export { marker } from './Init';\nexport { LABEL } from './labels';\n${PAGES}`, ...PARTS,
      './Init.tsx': "globalThis.__awInit = 'ran';\nexport const marker = 1;",
      './labels.tsx': "export const LABEL = 'label';",
    }, CLIENT);
    for (const page of ['./Pages.aw-Board.tsx', './Pages.aw-Editor.tsx']) {
      expect(output[page]).toMatch(/import ['"]\.\/Init['"];/);
      // A module that does nothing as it loads goes, as an import of it does.
      expect(output[page]).not.toContain('labels');
    }
  });

  it('still makes first, once, what a module makes as it loads, from its load twin alone', () => {
    // The program may have replaced the built-in, so making it still counts. The compiler reads
    // `format` through an import of its own too; a page reading neither imports the twin once.
    const pages = `import { format } from './format';\n${PAGES}`.replace("heading('Editor')", "heading('Editor' + format.format(0))");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './format.tsx': "export const format = new Intl.NumberFormat('en-GB', { style: 'decimal' });",
    }, CLIENT);
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board.match(/import ['"]\.\/format\.aw-0load\.tsx['"];/g)).toHaveLength(1);
    expect(board).not.toMatch(/['"]\.\/format['"]/);
    expect(output['./format.aw-0load.tsx']).toBe("const format = new Intl.NumberFormat('en-GB', { style: 'decimal' });\nexport { format };");
    // The module reads it back, and still exports it, after its other imports.
    const format = output['./format.tsx']!;
    expect(format).not.toContain('new Intl');
    expect(format).toContain('export { format };');
    expect(format.endsWith('import "./format.aw-0load.tsx";\nimport { format } from "./format.aw-0load.tsx";')).toBe(true);
  });

  it("leaves out a component a page doesn't show, importing its load twin for what it makes as it loads", () => {
    // A formatter at a component's top level made every page of the module download the component.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { Price } from './Price';")
      .replace('<EditorForm /></section>', '<EditorForm /><Price value={1} /></section>');
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './Price.tsx': "import './price.css';\nconst money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });\nexport function Price(props: { value: number }) { return <b>PriceMarker{money.format(props.value)}</b>; }",
    }, { ...CLIENT, resolveStylesheet: (specifier, importer) => specifier === './price.css' && importer === './Price.tsx' ? './price.css' : undefined });
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board).not.toContain('Price"');
    expect(board).not.toMatch(/['"]\.\/Price['"]/);
    // What loading the component did, where it was imported: its stylesheet, then its formatter.
    expect(board).toMatch(/import \{ BoardTable \} from '\.\/BoardTable';\nimport ['"]\.\/price\.css['"];\nimport ['"]\.\/Price\.aw-0load\.tsx['"];\n/);
    const twin = output['./Price.aw-0load.tsx']!;
    expect(twin.startsWith("const money = new Intl.NumberFormat('en-GB', ")).toBe(true);
    expect(twin.endsWith('\nexport { money };')).toBe(true);
    expect(twin).not.toContain('PriceMarker');
    expect(output['./Price.tsx']).toContain('PriceMarker');
    expect(output['./Price.tsx']).toContain('import { money } from "./Price.aw-0load.tsx";');
  });

  it('splits the code of a component printed behind a facade, which only re-exports it', () => {
    // A namespace import anywhere puts a module with exports only the compiler reads behind a
    // public facade (`link/modules.ts`): the twin found only the facade's re-export to split.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { Price } from './Price';")
      .replace('<EditorForm /></section>', '<EditorForm /><Price value="2024-01-01" /></section>');
    const { output } = compileModulesDetailed({
      './App.tsx': `import * as tools from './tools';\n${APP}\nexport const named = tools;`, './Pages.tsx': pages, ...PARTS,
      './tools.tsx': 'export const tool = 1;',
      './Price.tsx': "const published = new Intl.DateTimeFormat('en-GB');\nfunction format(value: string) { return published.format(new Date(value)); }\n"
        + 'export function Price(props: { value: string }) { return <b>PriceMarker{format(props.value)}</b>; }',
    }, CLIENT);
    expect(output['./Price.tsx']).toBe('export { Price } from "./Price.aw.tsx";');
    expect(output['./Pages.aw-Board.tsx']).toMatch(/import ['"]\.\/Price\.aw-0load\.tsx['"];/);
    expect(output['./Price.aw-0load.tsx']).toContain("const published = new Intl.DateTimeFormat('en-GB');");
    expect(output['./Price.aw.tsx']).toContain('import { published } from "./Price.aw-0load.tsx";');
    expect(output['./Price.aw.tsx']).not.toContain('new Intl');
  });

  it("leaves out a `.auwla` component with its own styles, importing the stylesheet the compiler made for it", () => {
    // The stylesheet of a `<style>` block is the compiler's output, never a file a host could
    // confirm: every styled component stayed in every page's copy.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { Field } from './Field.auwla';")
      .replace('<EditorForm /></section>', '<EditorForm /><Field /></section>');
    const field = "<style>\n  .field { color: green; }\n</style>\n\nexport function Field() { return <b class=\"field\">\"FieldMarker\"</b>; }\n";
    const { output } = compileModulesDetailed({ './App.tsx': APP, './Pages.tsx': pages, ...PARTS, './Field.auwla': field }, CLIENT);
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board).not.toMatch(/['"]\.\/Field\.auwla['"]/);
    expect(board).toMatch(/import ['"]\.\/Field\.auwla\.css['"];/);
    // With a formatter too, the board imports its twin after the stylesheet, where the component ran it.
    const formatted = field.replace('export function', "const money = new Intl.NumberFormat('en-GB');\nexport function").replace('FieldMarker', 'FieldMarker {money.format(1)}');
    const twin = compileModulesDetailed({ './App.tsx': APP, './Pages.tsx': pages, ...PARTS, './Field.auwla': formatted }, CLIENT).output;
    expect(twin['./Pages.aw-Board.tsx']).toMatch(/import ['"]\.\/Field\.auwla\.css['"];\nimport ['"]\.\/Field\.aw-0load\.auwla['"];/);
    expect(twin['./Field.aw-0load.auwla']).toContain("new Intl.NumberFormat('en-GB')");
    // The first `.auwla` module a process compiles loads its language, which takes seconds beside other tests.
  }, 30_000);

  it('loads the whole module from its twin when compiling changed what the twin would hold', () => {
    // `format` reads `OPTIONS`, which the compiler tracks as module state: the declaration it
    // prints reads the module's readers, which the twin can't hold apart from the module.
    const pages = `import { format } from './format';\n${PAGES}`.replace("heading('Editor')", "heading('Editor' + format.format(0))");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './format.tsx': "const OPTIONS = { style: 'decimal' };\nexport const format = new Intl.NumberFormat('en-GB', OPTIONS);",
    }, CLIENT);
    expect(output['./Pages.aw-Board.tsx']).toMatch(/import ['"]\.\/format\.aw-0load\.tsx['"];/);
    expect(output['./format.aw-0load.tsx']).toBe('import "./format.tsx";');
    expect(output['./format.tsx']).toContain('new Intl.NumberFormat(');
    expect(output['./format.tsx']).not.toContain('aw-0load');
  });

  it('loads the whole module from its twin when its top level runs inside the frame of its state', () => {
    // A component making a data group has its module's top level run in a frame
    // (`_sharedScope.enter()`), whose source computations the twin would run outside.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { Price } from './Price';")
      .replace('<EditorForm /></section>', '<EditorForm /><Price /></section>');
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './Price.tsx': "import { Group } from '@auwla/data';\nconst money = new Intl.NumberFormat('en-GB');\n"
        + 'export function Price() { const group = new Group(); return <b>{money.format(1)}{String(group)}</b>; }',
    }, CLIENT);
    const price = output['./Price.aw.tsx'] ?? output['./Price.tsx']!;
    expect(price.indexOf('_sharedScope.enter()')).toBeGreaterThan(-1);
    expect(price.indexOf("const money = new Intl.NumberFormat('en-GB');")).toBeGreaterThan(price.indexOf('_sharedScope.enter()'));
    expect(output['./Price.aw-0load.tsx']).toBe('import "./Price.tsx";');
  });

  it('leaves out a module that only declares, importing its stylesheets in its place', () => {
    // `form.css` styles every page the module's did: opening the board first must look the same.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport './pages.css';");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './EditorForm.tsx': "import './form.css';\nexport function EditorForm() { return <form>EditorFormMarker</form>; }",
    }, {
      ...CLIENT,
      resolveStylesheet: (specifier, importer) => specifier === './form.css' && importer === './EditorForm.tsx' ? './form.css' : undefined,
    });
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board).not.toContain('EditorForm');
    expect(board.indexOf('./form.css')).toBeGreaterThan(-1);
    expect(board.indexOf('./form.css')).toBeLessThan(board.indexOf('./pages.css'));
  });

  it('keeps an import without names after an import of the same module with names, which the build may erase', () => {
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { unused } from './Init';\nimport './Init';");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './Init.tsx': "globalThis.started = true;\nexport const unused = true;",
    }, CLIENT);
    for (const copy of ['./Pages.aw-Board.tsx', './Pages.aw-Editor.tsx']) {
      expect(output[copy]!).toMatch(/import ['"]\.\/Init['"];/);
    }
  });

  it('keeps as written an import nothing reads as a value, which the build erases or keeps by its settings', () => {
    // Unsplit, TypeScript erases `./Init`'s import, unless `verbatimModuleSyntax` keeps it: each
    // page's copy must ask the build the same.
    const pages = PAGES.replace("import { EditorForm } from './EditorForm';", "import { EditorForm } from './EditorForm';\nimport { started } from './Init';");
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': pages, ...PARTS,
      './Init.tsx': "globalThis.started = true;\nexport const started = true;",
    }, CLIENT);
    for (const copy of ['./Pages.aw-Board.tsx', './Pages.aw-Editor.tsx']) {
      expect(output[copy]!).toMatch(/import \{ started \} from ['"]\.\/Init['"];/);
      expect(output[copy]!).not.toMatch(/import ['"]\.\/Init['"];/);
    }
  });

  it('imports in its place what the module imported with attributes, with them', () => {
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': PAGES, ...PARTS,
      './EditorForm.tsx': "import './setup' with { mode: 'eager' };\nexport function EditorForm() { return <form>EditorFormMarker</form>; }",
      './setup.tsx': "globalThis.ready = true;",
    }, CLIENT);
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board).not.toContain('EditorForm');
    expect(board).toMatch(/import ['"]\.\/setup['"] with \{ mode: ['"]eager['"] \};/);
  });

  it('still loads first a module importing JSON, which keeps its `with`', () => {
    const { output } = compileModulesDetailed({
      './App.tsx': APP, './Pages.tsx': PAGES, ...PARTS,
      './EditorForm.tsx': "import labels from './labels.json' with { type: 'json' };\nexport function EditorForm() { return <form>{labels.title}</form>; }",
    }, CLIENT);
    expect(output['./Pages.aw-Board.tsx']!).toMatch(/import ['"]\.\/EditorForm['"];/);
    expect(output['./Pages.aw-Board.tsx']!).not.toContain('labels.json');
  });

  it('keeps a re-export it keeps among the imports, so what it loads runs in the same order', () => {
    // `./Board` ran before `./Init`; after the imports, `./Init` would run first.
    const { output } = compileModulesDetailed({
      './App.tsx': `import { Board, Editor } from './Pages';\nexport function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }`,
      './Pages.tsx': "export { Board } from './Board';\nimport './Init';\nexport function Editor() { return <p>Editor</p>; }",
      './Board.tsx': "globalThis.order = ['board'];\nexport function Board() { return <p>Board</p>; }",
      './Init.tsx': "globalThis.order.push('init');",
    }, CLIENT);
    const board = output['./Pages.aw-Board.tsx']!;
    expect(board.indexOf("from './Board'")).toBeGreaterThan(-1);
    expect(board.indexOf("from './Board'")).toBeLessThan(board.indexOf("'./Init'"));
    expect(board.match(/export \{ Board \}/g)).toHaveLength(1);
  });
});

describe('stays one module', () => {
  it.each([
    ['with state of its own', 'let opened = 0;'],
    ['with an object two copies would each hold', 'const cache = {};'],
    ['with a call when it loads', "console.log('loaded');"],
  ])('%s', (_name, line) => {
    const { output, routeComponents } = compile(`${line}\n${PAGES}`);
    expect(Object.keys(output).filter((path) => path.includes('.aw-'))).toEqual([]);
    expect(routeComponents!['./Pages.tsx#Board']).toBe('./Pages.tsx');
  });

  it('when a page assigns one of its top-level names, which every page saw change', () => {
    // Imported from a shared copy, `heading` would be read-only; held by each page, each its own.
    const pages = PAGES.replace("return <section><h1>{heading('Board')}", "heading = (text) => text; return <section><h1>{heading('Board')}");
    const { output, routeComponents } = compile(pages);
    expect(Object.keys(output).filter((path) => path.includes('.aw-'))).toEqual([]);
    expect(routeComponents!['./Pages.tsx#Board']).toBe('./Pages.tsx');
  });

  it.each([
    "eval('TITLE')",
    "(eval)('TITLE')",
    "(eval as typeof eval)('TITLE')",
  ])("when a page calls eval, whose code may read any of the module's names: %s", (call) => {
    // A copy keeps the names it sees read; `eval('TITLE')` reads one it can't see.
    const pages = PAGES.replace("heading('Board')", call);
    const { output, routeComponents } = compile(pages);
    expect(Object.keys(output).filter((path) => path.includes('.aw-'))).toEqual([]);
    expect(routeComponents!['./Pages.tsx#Board']).toBe('./Pages.tsx');
  });

  it('when another module imports it for something else', () => {
    const app = `${APP}\nimport { Board as Again } from './Pages';\nexport const again = Again;`;
    expect(Object.keys(compile(PAGES, CLIENT, app).output).filter((path) => path.includes('.aw-'))).toEqual([]);
  });

  it('in a dev build, which replaces modules by path', () => {
    const { output } = compile(PAGES, { ...CLIENT, hot: true });
    expect(Object.keys(output).filter((path) => path.includes('.aw-'))).toEqual([]);
  });

  it('on the server, which renders whichever route a request asks for', () => {
    const { output } = compile(PAGES, { routedEnvironment: 'server' });
    expect(Object.keys(output).filter((path) => path.includes('.aw-'))).toEqual([]);
  });
});
