/**
 * @file auwla.tsx
 * Authors the auwla comparison entirely in compiler-owned TSX.
 */
import type { BenchMode, BenchScenario } from '../contract';
import {
  makeSnapshot,
  mutatePlain,
  remaining,
  type Snapshot,
  type Todo,
} from '../model';

const store: { snapshot: Snapshot } = { snapshot: makeSnapshot(0) };
let mode: BenchMode = 'reactive';
let forcedRevision = 0;

interface AuwlaControls {
  reset(count: number, mode: BenchMode): void;
  run(scenario: BenchScenario): void;
}

export let auwlaControls: AuwlaControls;

function publishAuwlaControls(
  reset: AuwlaControls['reset'],
  run: AuwlaControls['run'],
): void {
  auwlaControls = { reset, run };
}

function AuwlaRow(props: { todo: Todo; forcedRevision: number }) {
  return (
    <li
      class={props.todo.completed ? 'completed' : ''}
      data-id={String(props.todo.id)}
    >
      {props.forcedRevision ? props.todo.title : props.todo.title}
    </li>
  );
}

export function AuwlaApp() {
  const reset = (count: number, nextMode: BenchMode): void => {
    store.snapshot = makeSnapshot(count);
    mode = nextMode;
    forcedRevision++;
  };
  const run = (scenario: BenchScenario): void => {
    if (mode === 'forced') {
      mutatePlain(store.snapshot, scenario);
      forcedRevision++;
    } else {
      mutatePlain(store.snapshot, scenario);
    }
  };
  publishAuwlaControls(reset, run);

  return (
    <div>
      <span>{store.snapshot.revision ? '' : ''}</span>
      <ul>
        {store.snapshot.todos.map((todo) => (
          <AuwlaRow
            key={todo.id}
            todo={todo}
            forcedRevision={mode === 'forced' ? forcedRevision : 0}
          />
        ))}
      </ul>
      <strong id="remaining">{remaining(store.snapshot)}</strong>
    </div>
  );
}
