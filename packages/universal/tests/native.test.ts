import { expect, it } from 'bun:test';
import { compileModulesDetailed } from '@auwla/compiler';
import { universalNativeLanguage } from '../src/native';

const path = './Fixture.auwla';

it('lowercases bare built-in tags in place and leaves the author\'s components alone', () => {
  const language = universalNativeLanguage();
  const authored = `
import { Text } from './ui';
export function App() {
  return (
    <View>
      <Pressable onPress={() => {}}><Text>"Imported"</Text></Pressable>
      <TextInput value="a" onChangeText={(text) => {}} />
      <ScrollView></ScrollView>
    </View>
  );
}`;
  const output = language.toTsx(authored, path);

  expect(output.code).toContain('<view>');
  expect(output.code).toContain('</view>');
  expect(output.code).toContain('<pressable onPress=');
  expect(output.code).toContain('<textinput value="a" onChangeText=');
  expect(output.code).toContain('<scrollview></scrollview>');
  // The imported Text is the author's component.
  expect(output.code).toContain('<Text>');

  // Lowercasing keeps every width, so offsets still lead to what the author wrote.
  const at = output.code.indexOf('textinput');
  expect(output.origin.original(at)).toBe(authored.indexOf('TextInput'));
  expect(language.toTsx(authored, path)).toBe(output);
});

it('gives the renderer the style scopes as template attributes and the events as sites', () => {
  const authored = `
<style>
  .row { padding: 4px; }
</style>
export function App() {
  let done = false;
  return (
    <View class={done ? "row done" : "row"}>
      <Pressable onPress={() => { done = !done; }}><Text>"Toggle"</Text></Pressable>
    </View>
  );
}`;
  const result = compileModulesDetailed({ './App.auwla': authored }, {
    entries: ['./App.auwla'],
    languages: [universalNativeLanguage()],
    runtimePath: './native-runtime',
  });
  const code = result.output['./App.auwla']!;
  const scope = /data-aw-s-[\w-]+/.exec(code)![0];

  // Every element carries the module's scope; the class is a property the renderer receives.
  expect(code).toContain(`["view", ["${scope}", ""], ["pressable", ["${scope}", ""], ["text", ["${scope}", ""], "Toggle"]]]`);
  expect(code).toContain('.className = ');
  expect(code).toContain('_MD.setFixedListener(_pressable, "press", ');
  // The scoped CSS selects the scope attribute; a native renderer translates it for its host.
  expect(result.css!['./App.auwla.css']).toContain(`.row:where([${scope}])`);
});
