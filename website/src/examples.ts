export const counterSource = `export function App() {
  let count = 0;
  const doubled = count * 2;

  return (
    <section>
      <h2>"Counter"</h2>
      <p>"Double: " doubled</p>

      <button onClick={() => {
        count--;
      }}>"−"</button>
      <output>count</output>
      <button onClick={() => {
        count++;
      }}>"+"</button>
    </section>
  );
}`;

export const listSource = `export function App() {
  let nextId = 3;
  let items = [
    { id: 1, label: 'Write a component' },
    { id: 2, label: 'Try keyed lists' },
  ];

  function add() {
    items = [...items, { id: nextId, label: 'Item ' + nextId }];
    nextId++;
  }

  function remove(id: number) {
    items = items.filter(item => item.id !== id);
  }

  return (
    <section>
      <h2>"Keyed list"</h2>
      <button onClick={add}>"Add an item"</button>
      <button onClick={() => {
        items = [...items].reverse();
      }}>"Reverse"</button>

      <ul>
        for (const item of items) {
          <li key={item.id}>
            item.label
            <button onClick={() => remove(item.id)}>"Remove"</button>
          </li>
        }
      </ul>
    </section>
  );
}`;
