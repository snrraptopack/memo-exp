import { expect, it } from 'bun:test';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { projectUniversalWeb } from '../src/language/checking';

/** The checking view of `authored`, as the TypeScript mapper projects it. */
function project(authored: string) {
  const normalized = auwlaSource.toTsx(authored, './App.auwla');
  return projectUniversalWeb({ code: normalized.code, mappings: [] } as never);
}

it('gives the checker typed definitions for Image and a <head>\'s Menu and MenuItem', () => {
  const { code } = project(`
export function App() {
  return (
    <View>
      <head>
        <Menu label="File"><MenuItem label="Save" onSelect={() => {}} /></Menu>
      </head>
      <Image src="/kyoto.png" alt="Kyoto" />
    </View>
  );
}`);

  // Unlike a build, the checking view keeps them as components, so each prop is checked.
  expect(code).toContain('function __AwUniversalMenu(_props: {\n  label: string;');
  expect(code).toContain('function __AwUniversalMenuItem(_props: {\n  label: string;\n  shortcut?: string;');
  expect(code).toContain("fit?: 'fill' | 'contain' | 'cover';");
});
