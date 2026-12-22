import { expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { universalWeb } from '../src/web';

it('type checks the generated components and reports invalid props', async () => {
  const folder = mkdtempSync(join(import.meta.dir, '../.types-test-'));

  await (async () => {
    const config = join(folder, 'tsconfig.json');
    const entry = join(folder, 'App.tsx');

    // Use the project's JSX declarations when checking the renderer's TSX.
    writeFileSync(config, JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ESNext',
        module: 'Preserve',
        moduleResolution: 'Bundler',
        jsx: 'preserve',
        types: ['@auwla/jsx-plus/types'],
        lib: ['ESNext', 'DOM', 'DOM.Iterable'],
        skipLibCheck: true,
      },
      files: ['./App.tsx'],
    }));

    function check(authored: string) {
      const projected = universalWeb.toTsx(authored, './App.auwla');
      writeFileSync(entry, projected.code);
      const result = Bun.spawnSync([process.execPath, 'check', '-p', config], { cwd: folder });

      return {
        exitCode: result.exitCode,
        output: result.stdout.toString() + result.stderr.toString(),
      };
    }

    const counter = readFileSync(join(import.meta.dir, 'fixtures/counter/WebChecks.auwla'), 'utf8');
    const valid = check(counter);
    expect(valid.exitCode, valid.output).toBe(0);

    // Every prop of every built-in, checked against the browser's own types.
    const all = check(`
import type { } from '@auwla/jsx-plus/types';
export function App(props: { class?: string }) {
  let box: HTMLDivElement | undefined;
  let film: HTMLVideoElement | undefined;
  let words: HTMLSpanElement | undefined;
  let picture: HTMLImageElement | undefined;
  return (
    <View {...props} ref={box} id="card" role="button" style="width: 40%;" aria-label="Card" aria-hidden={false} aria-expanded onClick={() => box?.scrollIntoView()}>
      <Text {...props} ref={words} maxLines={2} style="color: red;">"Hi " <Text class="strong">"you"</Text></Text>
      <Image {...props} ref={picture} src="a.png" alt="" style="width: 10px;" />
      <ScrollView {...props} style="height: 40px;" aria-label="Rows" />
      <ScrollView {...props} onRefresh={async () => {}} horizontal virtualize onScroll={() => {}} />
      <ScrollView {...props} pages page={1} ref={box} onPageChange={(page) => console.log(page + 1)}><View /></ScrollView>
      <Video {...props} src="a.mp4" autoPlay muted loop fit="cover" ref={film} onTimeUpdate={(event) => console.log((event.currentTarget as HTMLVideoElement).currentTime)} onEnded={() => film?.play()} />
      <WebView {...props} src="https://example.com" html="" aria-label="A page" onLoad={() => {}} />
      <Dialog {...props} aria-label="Sure?" style="padding: 4px;" onClose={() => {}}><View /></Dialog>
      <TextInput {...props} aria-label="Name" /><TextArea {...props} aria-label="About" />
    </View>
  );
}`);
    expect(all.exitCode, all.output).toBe(0);

    const invalid = check(counter.replace('disabled={count >= 3}', 'disabled="false"'));
    expect(invalid.exitCode, invalid.output).not.toBe(0);
    expect(invalid.output).toMatch(/(?:'string'|'"false"') is not assignable to type 'boolean/);
  })().finally(() => rmSync(folder, { recursive: true, force: true }));
});
