// The global `Element` that Cloudflare's runtime types declare for HTMLRewriter (from
// `wrangler types`, abridged). In a Worker app that also renders DOM components, it merges with
// the DOM's `Element`, and its methods' return types make `HTMLSelectElement` and others no longer
// assignable to `Element` or `HTMLElement`. The JSX types must not depend on that assignability.
interface Element {
  readonly removed: boolean;
  setAttribute(name: string, value: string): Element;
  removeAttribute(name: string): Element;
  before(content: string | ReadableStream | Response): Element;
  after(content: string | ReadableStream | Response): Element;
  prepend(content: string | ReadableStream | Response): Element;
  append(content: string | ReadableStream | Response): Element;
  remove(): Element;
}
