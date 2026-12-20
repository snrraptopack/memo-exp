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
  expect(output.code).not.toContain('function __AwUniversalPressable');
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
      const Pressable = UI.Pressable;
      return <View><Pressable /></View>;
    }
  `;

  const { code } = universalWeb.toTsx(authored, path);
  expect(code).toContain('<View><Text kind="local" /><UI.View /></View>');
  expect(code).toContain('<__AwUniversalView><Pressable /></__AwUniversalView>');
  expect(code).not.toContain('function __AwUniversalText');
  expect(code).not.toContain('function __AwUniversalPressable');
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

it('returns the original normalized result when the module uses no built-ins', () => {
  const authored = 'export function App() { return <svg><text>"Map"</text></svg> }';
  expect(universalWeb.toTsx(authored, path)).toBe(auwlaSource.toTsx(authored, path));
});
