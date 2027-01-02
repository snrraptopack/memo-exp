/**
 * Lazy route chunks (`split.ts`): which imports a client build loads with their routes, and the
 * code that loads them. Behaviour, with the modules loaded at run time, is in
 * `tests/cases/routes.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules, compileModulesDetailed } from '../../pipeline';
import type { CompileModulesOptions } from '../../options';

const CLIENT: CompileModulesOptions = { routedEnvironment: 'client' };

const PAGE = { './Profile.tsx': 'export function Profile() { return <h1>Profile</h1>; }' };

function compile(app: string, modules: Record<string, string> = PAGE, options: CompileModulesOptions = CLIENT) {
  return compileModules({ ...modules, './App.tsx': app }, options);
}

/** Whether the printed module still imports `./Profile` statically. */
const importsStatically = (code: string) => /import [^;]*from ['"]\.\/Profile(?:\.tsx)?['"]/.test(code);

describe('a component imported only for its routes loads with them', () => {
  const app = `import { Profile } from './Profile';
    export function App() { return <main><p route="/">Home</p><Profile route="/profile" /></main>; }`;

  it('drops the import, and reads the component from the router where it is shown', () => {
    const code = compile(app)['./App.tsx']!;
    expect(importsStatically(code)).toBe(false);
    expect(code).toContain('readRouteComponent("./Profile.tsx#Profile")');
  });

  it('gives the route\'s table entry the key and a loader resolving to the component, which the router registers', () => {
    const code = compile(app)['./App.tsx']!;
    // By name, so the bundler leaves the chunk's other exports out.
    expect(code).toContain('componentKey: "./Profile.tsx#Profile", moduleLoader: () => import("./Profile.tsx").then((m) => [m["Profile"]]) }');
    expect(code).not.toContain('registerRouteComponent');
  });

  it('loads the first route\'s module before anything mounts', () => {
    expect(compile(app)['./App.tsx']).toContain('prepareInitialRouteModules()');
  });

  it('keeps the import in a server build, which renders any route at once', () => {
    const code = compile(app, PAGE, { routedEnvironment: 'server' })['./App.tsx']!;
    expect(importsStatically(code)).toBe(true);
    expect(code).not.toContain('moduleLoader');
    expect(code).not.toContain('prepareInitialRouteModules');
    expect(code).not.toContain('readRouteComponent');
    // Named only, so the page the server renders can link the styles the browser's chunk loads.
    expect(code).toContain('componentKey: "./Profile.tsx#Profile"');
  });

  it('reports each split component and its module, for a tool to find its chunk\'s styles', () => {
    const { routeComponents } = compileModulesDetailed({ ...PAGE, './App.tsx': app }, CLIENT);
    expect(routeComponents).toEqual({ './Profile.tsx#Profile': './Profile.tsx' });
  });

  it('reports what each route loads, for the build report: a nested route its parent\'s component too', () => {
    const modules = {
      ...PAGE,
      './Settings.tsx': 'export function Settings() { return <section><p route="/">Overview</p><p route="/account">Account</p></section>; }',
    };
    const nested = `import { Profile } from './Profile';\nimport { Settings } from './Settings';
      export function App() { return <main><p route="/">Home</p><Profile route="/profile" /><Settings route="/settings" /></main>; }`;
    const { routeLoads } = compileModulesDetailed({ ...modules, './App.tsx': nested }, CLIENT);
    expect(routeLoads).toEqual({
      '/': [],
      '/profile': ['./Profile.tsx#Profile'],
      '/settings': ['./Settings.tsx#Settings'],
      '/settings/account': ['./Settings.tsx#Settings'],
    });
  });

  it('keeps it when no environment is given', () => {
    expect(importsStatically(compile(app, PAGE, {})['./App.tsx']!)).toBe(true);
  });

  it('keeps the other names of the same declaration', () => {
    const code = compile(
      `import { Profile, title } from './Profile';
       export function App() { return <main><h1>{title}</h1><Profile route="/profile" /></main>; }`,
      { './Profile.tsx': 'export const title = "Hi"; export function Profile() { return <h1>Profile</h1>; }' },
    )['./App.tsx']!;
    // `title` loads the module with the page, so splitting `Profile` would only add a wait.
    expect(code).not.toContain('moduleLoader');
    expect(importsStatically(code)).toBe(true);
  });

  it('splits a default import by its default export', () => {
    const code = compile(
      `import Profile from './Profile';
       export function App() { return <main><Profile route="/profile" /></main>; }`,
      { './Profile.tsx': 'export default function Profile() { return <h1>Profile</h1>; }' },
    )['./App.tsx']!;
    expect(code).toContain('componentKey: "./Profile.tsx#default", moduleLoader: () => import("./Profile.tsx").then((m) => [m["default"]]) }');
    expect(importsStatically(code)).toBe(false);
  });

  it('loads from the module that holds the table, wherever the import is written', () => {
    const output = compile(
      `import { Layout } from './pages/layout';
       export function App() { return <main><Layout /></main>; }`,
      {
        './pages/layout.tsx': `import { Profile } from './profile';
          export function Layout() { return <section><Profile route="/profile" /></section>; }`,
        './pages/profile.tsx': 'export function Profile() { return <h1>Profile</h1>; }',
      },
    );
    expect(output['./App.tsx']).toContain('import("./pages/profile.tsx")');
    expect(output['./pages/layout.tsx']).toContain('readRouteComponent("./pages/profile.tsx#Profile")');
    expect(output['./pages/layout.tsx']).not.toMatch(/from ['"]\.\/profile['"]/);
  });

  it('splits one module shown by two routes once, under one key', () => {
    const code = compile(`import { Profile } from './Profile';
      export function App() { return <main><Profile route="/a" /><Profile route="/b" /></main>; }`)['./App.tsx']!;
    expect(code.match(/componentKey: "\.\/Profile\.tsx#Profile"/g)).toHaveLength(2);    expect(importsStatically(code)).toBe(false);
  });

  it('allows uses that are erased with the types', () => {
    const code = compile(`import { Profile } from './Profile';
      type Props = Parameters<typeof Profile>[0];
      export function App() { return <main><Profile route="/profile" /></main>; }`)['./App.tsx']!;
    expect(code).toContain('moduleLoader');
  });
});

describe('a page behind a component of the same module loads with the routes of that component', () => {
  const PAGES = {
    './Inbox.tsx': 'export function Inbox() { return <h1>Inbox</h1>; }',
    './SignIn.tsx': 'export function SignIn() { return <h1>Sign in</h1>; }',
  };
  const IMPORTS = "import { Inbox } from './Inbox';\nimport { SignIn } from './SignIn';\n";
  const loadsOf = (app: string) => compileModulesDetailed({ ...PAGES, './App.tsx': IMPORTS + app }, CLIENT).routeLoads;

  const choosing = `function Home() { return <p>Home</p>; }
    function InboxRoute({ user }) { if (user === null) return <SignIn />; return <Inbox user={user} />; }
    export function App() { let user = null; return <main><Home route="/" /><InboxRoute route="/inbox" user={user} /><SignIn route="/sign-in" /></main>; }`;

  it('loads each page that the component chooses from, all at once', () => {
    const code = compile(IMPORTS + choosing, PAGES)['./App.tsx']!;
    expect(code).not.toMatch(/from ['"]\.\/(Inbox|SignIn)/);
    expect(code).toContain('metadata: { componentKey: "./Inbox.tsx#Inbox", moduleLoader: () => import("./Inbox.tsx").then((m) => [m["Inbox"]]), '
      + 'also: [{ componentKey: "./SignIn.tsx#SignIn", moduleLoader: () => import("./SignIn.tsx").then((m) => [m["SignIn"]]) }] }');
    expect(loadsOf(choosing)).toEqual({ '/': [], '/inbox': ['./Inbox.tsx#Inbox', './SignIn.tsx#SignIn'], '/sign-in': ['./SignIn.tsx#SignIn'] });
  });

  it('names them all in a server build', () => {
    const code = compile(IMPORTS + choosing, PAGES, { routedEnvironment: 'server' })['./App.tsx']!;
    expect(code).toContain('metadata: { componentKey: "./Inbox.tsx#Inbox", also: [{ componentKey: "./SignIn.tsx#SignIn" }] }');
  });

  it('whether the page is written inside that component, or goes through a second one', () => {
    expect(loadsOf(`function SignedIn({ user, children }) { return user === null ? <SignIn /> : <>{children}</>; }
      const Mail = () => <SignedIn user={null}><Inbox /></SignedIn>;
      export function App() { return <main><p route="/">Home</p><Mail route="/inbox" /></main>; }`))
      .toEqual({ '/': [], '/inbox': ['./Inbox.tsx#Inbox', './SignIn.tsx#SignIn'] });
    expect(loadsOf(`function SignedIn({ user, children }) { return user === null ? <SignIn /> : <>{children}</>; }
      export function App() { return <main><p route="/">Home</p><SignedIn route="/inbox" user={null}><Inbox /></SignedIn></main>; }`))
      .toEqual({ '/': [], '/inbox': ['./Inbox.tsx#Inbox', './SignIn.tsx#SignIn'] });
  });

  it.each([
    ['a part of a page that is written out here', '<main><p route="/">Home</p><section route="/inbox"><Inbox /></section></main>', ''],
    ['a part of a local page', '<main><p route="/">Home</p><Local route="/inbox" /></main>', 'function Local() { return <section><Inbox /></section>; }'],
    ['the component is shown without a route too', '<main><p route="/">Home</p><Local route="/inbox" /><Local /></main>', 'const Local = () => <Inbox />;'],
    ['the component is exported', '<main><p route="/">Home</p><Local route="/inbox" /></main>', 'export const Local = () => <Inbox />;'],
    ['the component is used as a value', '<main><p route="/">Home</p><Local route="/inbox" /></main>', 'const Local = () => <Inbox />; const pages = [Local];'],
    ['the component shows itself', '<main><p route="/">Home</p></main>', 'const Local = ({ deep }) => deep ? <Local /> : <Inbox />;'],
    ['every page has the route around it', '<Local route="/"><p route="/a">A</p><p route="/b">B</p></Local>', 'const Local = ({ children }) => <><Inbox />{children}</>;'],
  ])('but not where it is %s', (_name, shown, local) => {
    expect(compile(`${IMPORTS}${local}\nexport function App() { return ${shown}; }`, PAGES)['./App.tsx']).not.toContain('moduleLoader');
  });
});

describe('a component the page needs before its route is chosen stays in the page', () => {
  it.each([
    ['also shown without a route', `import { Profile } from './Profile';
      export function App() { return <main><Profile /><Profile route="/profile" /></main>; }`],
    ['also called', `import { Profile } from './Profile';
      export function App() { const view = Profile; return <main><Profile route="/profile" /></main>; }`],
    ['re-exported', `import { Profile } from './Profile'; export { Profile };
      export function App() { return <main><Profile route="/profile" /></main>; }`],
    ['imported as a namespace', `import * as pages from './Profile';
      export function App() { return <main><pages.Profile route="/profile" /></main>; }`],
    ['declared in the same module', `function Profile() { return <h1>Profile</h1>; }
      export function App() { return <main><Profile route="/profile" /></main>; }`],
    ['its name declared again inside', `import { Profile } from './Profile';
      export function App() { const show = (Profile) => Profile; return <main><Profile route="/profile" /></main>; }`],
  ])('%s', (_name, app) => {
    expect(compile(app)['./App.tsx']).not.toContain('moduleLoader');
  });

  it('imported by another module the page loads', () => {
    const output = compile(
      `import { Profile } from './Profile'; import { Nav } from './nav';
       export function App() { return <main><Nav /><Profile route="/profile" /></main>; }`,
      { ...PAGE, './nav.tsx': `import { Profile } from './Profile'; export function Nav() { return <nav><Profile /></nav>; }` },
    );
    expect(output['./App.tsx']).not.toContain('moduleLoader');
  });

  it('but not when that module itself loads with a route', () => {
    const output = compile(
      `import { Settings } from './settings';
       export function App() { return <main><Settings route="/settings" /></main>; }`,
      {
        ...PAGE,
        './settings.tsx': `import { Profile } from './Profile';
          export function Settings() { return <section><Profile route="/profile" /></section>; }`,
      },
    );
    expect(output['./App.tsx']).toContain('import("./settings.tsx")');
    expect(output['./App.tsx']).toContain('import("./Profile.tsx")');
  });

  it('omits split route components from createSuspendedSourceValue inputs inside <Group> + suspend', () => {
    const output = compile(
      `import { Group, $fetch } from '@auwla/data';
       import { Profile } from './Profile';
       export function App() {
         const store = $fetch('/api/store');
         return (
           <Group pending={() => <p>Loading</p>}>
             <div suspend>{store !== null && <Profile route="/profile" />}</div>
           </Group>
         );
       }`,
    );
    const code = output['./App.tsx']!;
    expect(importsStatically(code)).toBe(false);
    expect(code).toContain('readRouteComponent("./Profile.tsx#Profile")');
    const suspendInputs = /createSuspendedSourceValue\([^\n]*?, \(\) => \[([^\]]*)\]\)/.exec(code)?.[1] ?? '';
    expect(suspendInputs).not.toContain('Profile');
  });
});
