// Markup in a Worker app: elements whose DOM types clash with the merged `Element`
// (`element.d.ts`) still take their attributes, handlers and refs.
let choice = '';
let field: HTMLInputElement | null = null;

export function App() {
  return (
    <form action="/save">
      <select value={choice} onChange={event => { choice = event.currentTarget.value; }}>
        <option value="a">A</option>
      </select>
      <input ref={element => { field = element; }} value={choice} />
      <svg viewBox="0 0 10 10"><path d="M0 0L10 10" /></svg>
      <button type="submit" disabled={field === null}>Save</button>
    </form>
  );
}

// @ts-expect-error An unknown attribute is still an error.
export const Wrong = <select nope="yes" />;
