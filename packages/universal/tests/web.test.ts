import { expect, it } from 'bun:test';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { universalWeb } from '../src/web';

const path = './Fixture.auwla';

it('adds only the used components and maps back to the authored source', () => {
  const authored = 'export function App() { return <View><Text>"Hello"</Text></View> }';
  const output = universalWeb.toTsx(authored, path);
  const open = output.code.indexOf('__AwUniversalView');
  const close = output.code.indexOf('__AwUniversalView', open + 1);

  expect(output.code).toContain('<__AwUniversalView><__AwUniversalText>');
  expect(output.code).toContain('</__AwUniversalText></__AwUniversalView>');
  expect(output.code).toContain('function __AwUniversalText');
  expect(output.code).not.toContain('function __AwUniversalImage');
  expect(output.origin.original(open)).toBe(authored.indexOf('View'));
  expect(output.origin.original(close)).toBe(authored.lastIndexOf('View'));
  expect(output.origin.original(output.code.indexOf('Hello'))).toBe(authored.indexOf('Hello'));
  expect(universalWeb.toTsx(authored, path)).toBe(output);
});

it('retains all bindings in scope and recognizes built-ins only as bare tags', () => {
  const authored = `
    import { Text } from './ui';
    import * as UI from './ui';
    export function Local(View: typeof UI.View) {
      return <View><Text kind="local" /><UI.View /></View>;
    }
    export function App() {
      const Image = UI.Image;
      return <View><Image /></View>;
    }
  `;

  const { code } = universalWeb.toTsx(authored, path);
  expect(code).toContain('<View><Text kind="local" /><UI.View /></View>');
  expect(code).toContain('<__AwUniversalView><Image /></__AwUniversalView>');
  expect(code).not.toContain('function __AwUniversalText');
  expect(code).not.toContain('function __AwUniversalImage');
});

it('keeps SVG, browser globals, unknown names and private aliases distinct', () => {
  const authored = `
    export function App() {
      const __AwUniversalText = 'Browser text';
      const node = new Text(__AwUniversalText);
      return <><svg><view /><text>"Map"</text></svg><Text>node.data</Text><Veiw /></>;
    }
  `;

  const { code } = universalWeb.toTsx(authored, path);
  expect(code).toContain('<svg><view /><text>{"Map"}</text></svg>');
  expect(code).toContain('new Text(__AwUniversalText)');
  expect(code).toContain('<__AwUniversal_Text>{node.data}</__AwUniversal_Text>');
  expect(code).toContain('<Veiw />');
});

it('returns the normalized module unchanged when it uses no built-ins', () => {
  const authored = 'export function App() { return <svg><text>"Map"</text></svg> }';
  const output = universalWeb.toTsx(authored, path);

  expect(output.code).toBe(auwlaSource.toTsx(authored, path).code);
  expect(output.code).not.toContain('__AwUniversal');
});

it('passes class and the module\'s style scopes to the elements the built-ins render', () => {
  const authored = `
<style>
  .card { padding: 8px; }
</style>
export function Card({ done }: { done: boolean }) {
  return (
    <View class={done ? "card done" : "card"}>
      <Text class="label">"Hi"</Text>
      <TextInput placeholder="Name" />
    </View>
  );
}`;
  const { code } = universalWeb.toTsx(authored, path);
  const scope = /data-aw-s-[\w-]+/.exec(code)![0];

  // The tags carry the scope as a prop, and each definition puts it on its element.
  expect(code).toContain(`<__AwUniversalView class={done ? "card done" : "card"} ${scope}="">`);
  expect(code).toContain(`'${scope}': scope0,`);
  // With no more props than the module uses.
  expect(code).toContain(`return <div class={className} ${scope}={scope0}>{children}</div>`);
  expect(code).toContain(`return <span class={className} ${scope}={scope0}>{children}</span>`);
  expect(code).toContain(`onKeyDown={keyDown} placeholder={placeholder} ${scope}={scope0} />`);
  // Only the built-ins the module uses are defined.
  expect(code).not.toContain('function __AwUniversalImage');
  expect(code).not.toContain('function __AwUniversalScrollView');
});

it('gives View and Text the web\'s pointer events, which disabled stops', () => {
  const authored = `
export function App() {
  let count = 0;
  return (
    <View onClick={() => count++} disabled={count >= 3}>
      <Text onPointerDown={(event) => console.log(event.clientX)}>"Press"</Text>
    </View>
  );
}`;
  const { code } = universalWeb.toTsx(authored, path);

  // Each event is a typed prop the element receives, unless the built-in is disabled.
  expect(code).toContain("'onClick'?: (event: MouseEvent) => void;");
  expect(code).toContain("'onPointerDown'?: (event: PointerEvent) => void;");
  expect(code).toContain("'disabled'?: boolean;");
  expect(code).toContain('onClick={disabled ? undefined : onClick}');
  expect(code).toContain("aria-disabled={disabled ? 'true' : undefined}");
});

it('defines Image as an <img> that fits its picture, and lowercases a <head>\'s Menu and MenuItem', () => {
  const authored = `
export function App() {
  return (
    <View>
      <head>
        <Menu label="File"><MenuItem label="Save" onSelect={() => {}} /></Menu>
      </head>
      <Image src="/kyoto.png" alt="Kyoto at dusk" fit="cover" />
    </View>
  );
}`;
  const { code } = universalWeb.toTsx(authored, path);

  expect(code).toContain('<__AwUniversalImage src="/kyoto.png" alt="Kyoto at dusk" fit="cover" />');
  expect(code).toContain('function __AwUniversalImage');
  expect(code).toContain("style={`object-fit: ${fit ?? 'fill'};`}");

  // The window menu is the head's own elements: no component is defined for it.
  expect(code).toContain('<menu label="File"><menuitem label="Save" onSelect={() => {}} /></menu>');
  expect(code).not.toContain('function __AwUniversalMenu');
});

it('leaves a component the author named Menu alone', () => {
  const authored = `
import { Menu } from './ui';
export function App() {
  return <View><Menu label="Mine" /></View>;
}`;
  const { code } = universalWeb.toTsx(authored, path);

  expect(code).toContain('<Menu label="Mine" />');
});

it('accepts a <head>\'s Menu in a module whose <style> asks the compiler where its elements are', () => {
  // A local <style> has the compiler's checks read the module while Menu is still a component
  // name; they must read it as the <menu> the build compiles.
  const authored = `
<style>
  .app { padding: 8px; }
</style>
export function App() {
  return (
    <View class="app">
      <head>
        <Menu label="File"><MenuItem label="Save" onSelect={() => {}} /></Menu>
      </head>
    </View>
  );
}`;
  const { code } = universalWeb.toTsx(authored, path);

  expect(code).toMatch(/<menu label="File"[^>]*><menuitem label="Save"/);
});

it('makes something with a role to press answer to the keyboard, and says its states', () => {
  const { code } = universalWeb.toTsx(`
export function App() {
  let on = false;
  return <View role="switch" aria-label="Sounds" aria-checked={on} onClick={() => { on = !on; }} />;
}`, path);

  expect(code).toContain('role={role}');
  expect(code).toContain('aria-label={ariaLabel}');
  expect(code).toContain('aria-checked={ariaChecked === undefined ? undefined : `${ariaChecked}`}');
  expect(code).toMatch(/tabIndex=\{.*switch.*\? 0 : undefined\} onKeyDown=\{keyDown\}/);
});

it('gives a definition every prop when a tag spreads some', () => {
  const { code } = universalWeb.toTsx('export function App(props) { return <Text {...props}>"Hi"</Text>; }', path);
  expect(code).toContain('onPointerCancel={disabled ? undefined : onPointerCancel}');
  expect(code).toContain('aria-expanded=');
});
