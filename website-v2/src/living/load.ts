// Keep the editor, preview runtime and compiler out of the Cloudflare Worker.
export function load() {
  if (import.meta.env.SSR) {
    throw new Error('auwla: The interactive compiler needs a browser.');
  }
  return import('./host');
}
