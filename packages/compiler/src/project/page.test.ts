/** The build-time page: written into a page's HTML when it cannot change, with its stylesheets. */
import { describe, expect, it } from 'bun:test';
import { createProject, type CompiledProject } from './project';
import type { ProjectHost } from './host';
import { initialPage } from './page';

function memoryHost(files: Record<string, string>): ProjectHost {
  return { readFile: (path) => files[path] };
}

async function built(files: Record<string, string>, routedEnvironment?: 'client'): Promise<CompiledProject> {
  const build = await createProject({ entries: ['./src/main.ts'], host: memoryHost(files), ...(routedEnvironment === undefined ? {} : { routedEnvironment }) }).build();
  if (!build.ok) throw build.error;
  return build;
}

const SHELL = '<!doctype html><html><head><title>Page</title></head><body><div id="root"></div><script type="module" src="/src/main.ts"></script></body></html>';

/** A static page importing three stylesheets: the entry's, then the card's (a dependency), then the app's. */
const STATIC_APP = {
  './src/main.ts': `import './base.css';\nimport { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
  './src/App.tsx': `import { Card } from './Card';\nimport './app.css';\nexport function App() { return <main><Card title="Hello" /></main>; }\n`,
  './src/Card.tsx': `import './card.css';\nexport function Card({ title }: { title: string }) { return <h1>{title}</h1>; }\n`,
};

describe('the build-time page', () => {
  it('lists the stylesheets the program imports, in the order a browser applies them', async () => {
    const build = await built(STATIC_APP);
    expect(build.stylesheets).toEqual(['./src/base.css', './src/card.css', './src/app.css']);
  });

  it('lists the stylesheets each route component brings with its route, apart from the eager ones', async () => {
    const build = await built({
      './src/main.ts': `import './base.css';\nimport { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './src/App.tsx': `import { Home } from './Home';\nimport { Detail } from './Detail';\nexport function App() { return <main><Home route="/" /><Detail route="/detail" /></main>; }\n`,
      './src/Home.tsx': `import './home.css';\nimport './base.css';\nexport function Home() { return <p>Home</p>; }\n`,
      './src/Detail.tsx': `import './detail.css';\nexport function Detail() { return <p>Detail</p>; }\n`,
    }, 'client');
    const keys = Object.entries(build.routeComponents ?? {});
    const keyOf = (module: string) => keys.find(([, path]) => path === module)?.[0];
    // `base.css` loads with the entry, so neither route brings it.
    expect(build.routeStylesheets).toEqual({
      [keyOf('./src/Home.tsx')!]: ['./src/home.css'],
      [keyOf('./src/Detail.tsx')!]: ['./src/detail.css'],
    });
    expect(build.stylesheets).toEqual(['./src/base.css', './src/home.css', './src/detail.css']);
  });

  it("lists each page's stylesheets when one module holds several route pages, printed once per page", async () => {
    const build = await built({
      './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './src/App.tsx': `import { Board, Editor } from './Pages';\nexport function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }\n`,
      './src/Pages.tsx': `import './pages.css';\nimport { Table } from './Table';\nimport { Form } from './Form';\n`
        + `export function Board() { return <section><Table /></section>; }\nexport function Editor() { return <section><Form /></section>; }\n`,
      './src/Table.tsx': `import './table.css';\nexport function Table() { return <table>Rows</table>; }\n`,
      './src/Form.tsx': `import './form.css';\nexport function Form() { return <form>Fields</form>; }\n`,
    }, 'client');
    expect(build.routeComponents).toEqual({ './src/Pages.tsx#Board': './src/Pages.aw-Board.tsx', './src/Pages.tsx#Editor': './src/Pages.aw-Editor.tsx' });
    // A copy leaving `./Form` out still imports `form.css`: a global stylesheet styled every page
    // of the module, and a page must look the same whichever route a visitor opened first.
    expect(build.routeStylesheets).toEqual({
      './src/Pages.tsx#Board': ['./src/pages.css', './src/table.css', './src/form.css'],
      './src/Pages.tsx#Editor': ['./src/pages.css', './src/table.css', './src/form.css'],
    });
  });

  it("lists a page's stylesheets when its copy imports a component's load twin in the component's place", async () => {
    const build = await built({
      './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './pages/App';\nmount('root', App);\n`,
      './src/pages/App.tsx': `import { Board, Editor } from './Pages';\nexport function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }\n`,
      './src/pages/Pages.tsx': `import { Table } from '../ui/Table';\nimport { Price } from '../ui/Price';\n`
        + `export function Board() { return <section><Table /></section>; }\nexport function Editor() { return <section><Price /></section>; }\n`,
      './src/ui/Table.tsx': `import './table.css';\nexport function Table() { return <table>Rows</table>; }\n`,
      './src/ui/Price.tsx': `import './price.css';\nconst money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });\n`
        + `export function Price() { return <b>{money.format(1)}</b>; }\n`,
      // A copy moves a stylesheet only by a path the project confirmed.
      './src/ui/table.css': 'table { color: gray; }',
      './src/ui/price.css': 'b { color: green; }',
    }, 'client');
    expect(build.output['./src/pages/Pages.aw-Board.tsx']).toContain('import "../ui/Price.aw-0load.tsx";');
    expect(build.output['./src/ui/Price.aw-0load.tsx']).toContain('new Intl.NumberFormat(');
    // The board makes the formatter without the component, and looks the same as the module did.
    expect(build.routeStylesheets).toEqual({
      './src/pages/Pages.tsx#Board': ['./src/ui/table.css', './src/ui/price.css'],
      './src/pages/Pages.tsx#Editor': ['./src/ui/table.css', './src/ui/price.css'],
    });
  });

  it("finds a page's stylesheets through an import by alias, which its copy prints as a relative one", async () => {
    const files = {
      './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './src/App.tsx': `import { Board, Editor } from './Pages';\nexport function App() { return <main><p route="/">Home</p><Board route="/board" /><Editor route="/edit" /></main>; }\n`,
      './src/Pages.tsx': `import { Table } from '~/Table';\nimport { Form } from '~/Form';\n`
        + `export function Board() { return <section><Table /></section>; }\nexport function Editor() { return <section><Form /></section>; }\n`,
      './src/Table.tsx': `import './table.css';\nexport function Table() { return <table>Rows</table>; }\n`,
      './src/Form.tsx': `import './form.css';\nexport function Form() { return <form>Fields</form>; }\n`,
    };
    const host = { ...memoryHost(files), resolve: (specifier: string) => specifier.startsWith('~/') ? `./src/${specifier.slice(2)}.tsx` : undefined };
    const build = await createProject({ entries: ['./src/main.ts'], host, routedEnvironment: 'client' }).build();
    if (!build.ok) throw build.error;
    expect(build.routeStylesheets).toEqual({
      './src/Pages.tsx#Board': ['./src/table.css', './src/form.css'],
      './src/Pages.tsx#Editor': ['./src/table.css', './src/form.css'],
    });
  });

  it('writes a page that cannot change into its HTML, with no script and its stylesheets linked', async () => {
    const build = await built(STATIC_APP);
    expect(build.initialRender.kind).toBe('html');
    const page = initialPage(SHELL, './index.html', build);

    expect(page).not.toBeNull();
    expect(page).toContain('<div id="root"><main><h1>Hello</h1></main></div>');
    expect(page).not.toContain('<script');
    expect(page).toContain('<link rel="stylesheet" href="./src/base.css">\n<link rel="stylesheet" href="./src/card.css">\n<link rel="stylesheet" href="./src/app.css">');
    // The rest of the file is kept as written.
    expect(page!.startsWith('<!doctype html><html><head><title>Page</title></head><body>')).toBe(true);
  });

  it('finds the entry from a script src relative to the page', async () => {
    const build = await built(STATIC_APP);
    const relative = SHELL.replace('src="/src/main.ts"', 'src="src/main.ts"');
    expect(initialPage(relative, './index.html', build)).toContain('<h1>Hello</h1>');
  });

  it('leaves an interactive page to its browser program', async () => {
    const build = await built({
      './src/main.ts': `import { mount } from '@auwla/runtime';\nimport { App } from './App';\nmount('root', App);\n`,
      './src/App.tsx': `export function App() { let count = 0; return <button onClick={() => count++}>{count}</button>; }\n`,
    });
    expect(build.initialRender.kind).toBe('browser');
    expect(initialPage(SHELL, './index.html', build)).toBeNull();
  });

  it('leaves a page reading a CSS module to the browser: its class names are the bundler\'s', async () => {
    const build = await built({
      ...STATIC_APP,
      './src/Card.tsx': `import styles from './card.module.css';\nexport function Card({ title }: { title: string }) { return <h1 class={styles.title}>{title}</h1>; }\n`,
    });
    expect(build.initialRender.kind).toBe('browser');
  });

  it('leaves a shell it cannot rewrite safely alone', async () => {
    const build = await built(STATIC_APP);
    const cases = [
      SHELL.replace('</body>', '<script>window.x = 1</script></body>'),
      SHELL.replace('<div id="root"></div>', '<div id="root">loading</div>'),
      SHELL.replace('<div id="root"></div>', '<section><div id="root"></div></section>'),
      SHELL.replace('src="/src/main.ts"', 'src="/src/other.ts"'),
      SHELL.replace('src="/src/main.ts"', 'src="/src/main.ts?v=1"'),
      SHELL.replace('<head>', '<head><base href="/app/">'),
      SHELL.replace('<div id="root"></div>', '<div id="root"/>'),
    ];
    for (const shell of cases) expect(initialPage(shell, './index.html', build)).toBeNull();
  });
});
