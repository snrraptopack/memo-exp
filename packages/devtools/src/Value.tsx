/** Small pieces that the views of the devtools share: a value that opens, and a place in the code that opens the editor. */

/** A value in one line. One that says more when it is whole opens with a click. */
export function Value(props: { short: string; full: string; label?: string }) {
  let open = false;
  const toggle = () => { open = !open; };
  return (
    <div class="value">
      {props.full === props.short ? (
        <span class="mono">{props.short}</span>
      ) : (
        <button class="unfold mono" type="button" aria-expanded={open ? 'true' : 'false'} onClick={toggle}>
          <span class="turned">{open ? '▾' : '▸'}</span> {open && props.label !== undefined ? props.label : props.short}
        </button>
      )}
      {open ? <pre class="whole mono">{props.full}</pre> : null}
    </div>
  );
}

/** `src/App.auwla:12`: a click opens it in the editor. */
export function At(props: { place: string; onOpen: (place: string) => void }) {
  return (
    <button class="at mono" type="button" title="Open in your editor" onClick={() => props.onOpen(props.place)}>{props.place}</button>
  );
}
