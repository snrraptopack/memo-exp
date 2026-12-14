// Capture the pointer on the divider so a drag continues over the iframe.
export function enableResize(workspace: HTMLElement) {
  const events = new AbortController();
  const options = { signal: events.signal };
  for (const handle of workspace.querySelectorAll<HTMLElement>('.lc-split')) {
    const container = handle.parentElement!;
    const columns = handle.classList.contains('lc-columns');
    const property = columns ? '--editor-share' : '--graph-share';
    const lower = Number(handle.getAttribute('aria-valuemin'));
    const upper = Number(handle.getAttribute('aria-valuemax'));
    const initial = Number(handle.getAttribute('aria-valuenow'));
    let min = lower;
    let max = upper;
    let value = initial;

    // Read the rendered split after layout changes. CSS enforces minimum
    // pane widths and gives the graph a larger default share on phones.
    const observer = new ResizeObserver(() => {
      if (!handle.offsetWidth) return;
      const rect = container.getBoundingClientRect();
      const position = handle.getBoundingClientRect();
      if (columns) {
        min = Math.max(lower, 36000 / rect.width);
        max = Math.min(upper, 100 - 32600 / rect.width);
        value = (position.left - rect.left) / rect.width * 100;
      } else {
        value = (position.top - rect.top) / rect.height * 100;
      }
      handle.setAttribute('aria-valuemin', String(Math.round(min)));
      handle.setAttribute('aria-valuemax', String(Math.round(max)));
      handle.setAttribute('aria-valuenow', String(Math.round(value)));
    });
    observer.observe(container);
    observer.observe(handle);
    events.signal.addEventListener('abort', () => observer.disconnect());

    function set(percent: number) {
      value = Math.min(max, Math.max(min, percent));
      container.style.setProperty(property, value + '%');
      handle.setAttribute('aria-valuenow', String(Math.round(value)));
    }

    handle.addEventListener('pointerdown', event => {
      if (event.button === 0) handle.setPointerCapture(event.pointerId);
    }, options);
    handle.addEventListener('pointermove', event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const rect = container.getBoundingClientRect();
      const share = columns
        ? (event.clientX - rect.left) / rect.width
        : (event.clientY - rect.top) / rect.height;
      set(100 * share);
    }, options);
    function reset() {
      set(!columns && matchMedia('(max-width: 840px)').matches ? 64 : initial);
      container.style.removeProperty(property);
    }
    handle.addEventListener('dblclick', reset, options);
    handle.addEventListener('keydown', event => {
      if (event.key === (columns ? 'ArrowLeft' : 'ArrowUp')) {
        set(value - 5);
      } else if (event.key === (columns ? 'ArrowRight' : 'ArrowDown')) {
        set(value + 5);
      } else if (event.key === 'Home' || event.key === 'End') {
        set(event.key === 'Home' ? min : max);
      } else if (event.key === 'Enter') {
        reset();
      } else {
        return;
      }
      event.preventDefault();
    }, options);
  }
  return () => events.abort();
}
