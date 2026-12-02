import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

function compile(source: string, modules: Record<string, string> = {}): void {
  compileModules({ ...modules, './App.tsx': source });
}

describe('action execution contracts', () => {
  it('rejects a known action before component setup can dispatch it', () => {
    expect(() => compile(`
      import { $fetch } from '@auwla/data';

      export function App() {
        const saved = $fetch('/save', { method: 'POST' });
        return <p>{saved}</p>;
      }
    `)).toThrow('`$fetch` sends a POST request while the component is being set up');
  });

  it('rejects module actions and follows called local helpers', () => {
    expect(() => compile(`
      import { $fetch } from '@auwla/data';
      const saved = $fetch('/save', { method: 'DELETE' });
    `)).toThrow('`$fetch` sends a DELETE request when the module loads');

    expect(() => compile(`
      import { $fetch } from '@auwla/data';

      function save() {
        return $fetch('/save', { method: 'PATCH' });
      }

      export function App() {
        save();
        return <p />;
      }
    `)).toThrow('`save` sends a PATCH request while the component is being set up');
  });

  it('rejects an action inside a body if and a destructuring default', () => {
    expect(() => compile(`
      import { $fetch } from '@auwla/data';

      export function App(props) {
        if (props.ready) {
          $fetch('/save', { method: 'PUT' });
        }
        return <p />;
      }
    `)).toThrow('`$fetch` sends a PUT request while the component is being set up');

    expect(() => compile(`
      import { $fetch } from '@auwla/data';

      export function App(props) {
        const { saved = $fetch('/save', { method: 'POST' }) } = props;
        return <p>{saved}</p>;
      }
    `)).toThrow('`$fetch` sends a POST request while the component is being set up');
  });

  it('follows an imported action facade reached from setup', () => {
    expect(() => compile(`
      import { save } from './client';

      export function App() {
        save();
        return <p />;
      }
    `, {
      './client.ts': `
        import { $fetch } from '@auwla/data';
        export const save = () => $fetch('/save', { method: 'POST' });`,
    })).toThrow('auwla: `save` sends a POST request while the component is being set up (./client.ts:3:35)');
  });

  it('allows event and effect actions without treating callback creation as invocation', () => {
    compile(`
      import { $fetch } from '@auwla/data';

      function save() {
        return $fetch('/save', { method: 'POST' });
      }

      export function App() {
        $effect(() => { save(); });
        register(() => { save(); });
        return <button onClick={async () => { await save(); }}>save</button>;
      }
    `);
  });

  it('keeps unknown methods opaque and permits paused requests', () => {
    expect(() => compile(`
      import { $fetch } from '@auwla/data';

      export function App() {
        const unknown = $fetch('/data', { method });
        const paused = $fetch(null, { method: 'POST' });
        return <p>{unknown}{paused}</p>;
      }
    `)).not.toThrow();
  });
});
