/**
 * Lists made from several requests (`wiki/compiler/sources.md`, "Callbacks of array methods"). The
 * guard around `map` waits while a row does, so the rows it gives need no check of their own, and a
 * page shows the same whichever request answers first.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const rows = (container: HTMLElement) => [...container.querySelectorAll('li')].map((row) => row.textContent);
const waiting = (container: HTMLElement) => container.querySelector('i')?.textContent === 'wait';

const EDITED = (list: string) => `
  import { $fetch, Group } from '@auwla/data';
  export function App() {
    const list = $fetch('/rows/list');
    const edit = $fetch('/rows/edit');
    const rows = ${list};
    return <Group pending={() => <i>wait</i>} error={() => <i>failed</i>}><ol>{rows.map((row) => <li key={row.id}>{row.name}{row.score > 2 && <b>{row.score}</b>}</li>)}</ol></Group>;
  }`;
const LIST = { rows: [{ id: 1, name: 'one', score: 1 }, { id: 2, name: 'two', score: 3 }] };
const CHANGED = 'list.rows.map((row) => row.id === edit.id ? { ...row, name: edit.name } : row)';

behaves('rows of two requests: the list answers first', {
  source: EDITED(CHANGED),
  steps: [{ respond: '/rows/list', value: LIST }, { respond: '/rows/edit', value: { id: 2, name: 'changed' } }],
  check(container, observation) {
    expect(waiting(container)).toBe(observation < 2);
    expect(rows(container)).toEqual(observation < 2 ? [] : ['one', 'changed3']);
  },
});

behaves('rows of two requests: the edit answers first', {
  source: EDITED(CHANGED),
  steps: [{ respond: '/rows/edit', value: { id: 2, name: 'changed' } }, { respond: '/rows/list', value: LIST }],
  check(container, observation) {
    expect(rows(container)).toEqual(observation < 2 ? [] : ['one', 'changed3']);
  },
});

behaves('rows of two requests: an empty list does not wait for the other', {
  source: EDITED(CHANGED),
  steps: [{ respond: '/rows/list', value: { rows: [] } }],
  check(container, observation) {
    expect(waiting(container)).toBe(observation < 1);
  },
});

behaves('rows of two requests: a failed one shows the error view', {
  source: EDITED(CHANGED),
  steps: [{ respond: '/rows/list', value: LIST }, { respond: '/rows/edit', status: 500, value: { message: 'no' } }],
  check(container, observation) {
    expect(container.querySelector('i')?.textContent).toBe(['wait', 'wait', 'failed'][observation]);
  },
});

behaves('rows of two requests: a method after map reads rows that may be waiting', {
  source: EDITED(`${CHANGED}.filter((row) => row.name.length > 3)`),
  steps: [{ respond: '/rows/list', value: LIST }, { respond: '/rows/edit', value: { id: 1, name: 'longer' } }],
  check(container, observation) {
    expect(rows(container)).toEqual(observation < 2 ? [] : ['longer']);
  },
});

behaves('rows of two requests: only the row that needs the other request makes the list wait', {
  source: EDITED('list.rows.map((row) => row.score > 2 ? { ...row, name: edit.name } : row)'),
  steps: [{ respond: '/rows/list', value: { rows: [{ id: 1, name: 'one', score: 1 }] } }],
  check(container, observation) {
    expect(rows(container)).toEqual(observation < 1 ? [] : ['one']);
  },
});

behaves('a request inside an object waits with the object, and holds its answer', {
  source: `
    import { $fetch, Group } from '@auwla/data';
    export function App() {
      const user = $fetch('/rows/user');
      const box = { user, at: 1 };
      return <Group pending={() => <i>wait</i>}><p>{box.user.name}{box.at}</p></Group>;
    }`,
  steps: [{ respond: '/rows/user', value: { name: 'Ada' } }],
  check(container, observation) {
    expect(container.querySelector('p')?.textContent).toBe(['waitwait', 'Ada1'][observation]);
  },
});
