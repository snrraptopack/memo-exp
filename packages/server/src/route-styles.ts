/**
 * A lazy route's styles on a page the server renders (the compiler's
 * `wiki/compiler/routes.md`, "A lazy route's styles").
 *
 * A browser build loads a component that only a route shows with its route, in a chunk of its
 * own, and that chunk brings its stylesheets. On a page the server rendered, the chunk runs only
 * after the page shows, so the route's markup would show unstyled first. The tool knows which
 * stylesheets each chunk loads; the server knows which route components it rendered. Their
 * links go into the document's head before the page is sent. So do preloads of the chunks
 * themselves, which the browser would otherwise find only after running the page's own script.
 */

/** Stylesheet URLs by route component key, as the tool's build found them. */
export type RouteStyles = Readonly<Record<string, readonly string[]>>;

/**
 * `prefix` (the document up to the app's outlet) with a stylesheet link for each style of the
 * given route components that it does not link already. The links close the head; a template
 * with no head in its prefix gets them just before the outlet, where a stylesheet still applies
 * before the app's markup shows.
 */
export function withRouteStyles(prefix: string, components: readonly string[], styles: RouteStyles | undefined): string {
  if (styles === undefined || components.length === 0) {
    return prefix;
  }

  const hrefs: string[] = [];
  for (const component of components) {
    for (const href of styles[component] ?? []) {
      if (!hrefs.includes(href) && !prefix.includes(`href="${escapeAttribute(href)}"`)) hrefs.push(href);
    }
  }
  if (hrefs.length === 0) {
    return prefix;
  }

  const links = hrefs.map((href) => `<link rel="stylesheet" href="${escapeAttribute(href)}">`).join('');
  const head = /<\/head\s*>/i.exec(prefix);
  if (head === null) {
    return prefix + links;
  }
  return prefix.slice(0, head.index) + links + prefix.slice(head.index);
}

/** Script URLs by route component key: the component's chunk first, then what it imports. */
export type RouteScripts = Readonly<Record<string, readonly string[]>>;

/** The last document a build's route files were linked in, and the result for each set of components. */
const linked = new WeakMap<RouteScripts, { readonly prefix: string; readonly styles: RouteStyles | undefined; readonly made: Map<string, string> }>();

/**
 * `prefix` with the styles and scripts of the given route components. A build's files are fixed,
 * so a page of the same routes gets the same text again, unless each has its own nonce.
 */
export function withRouteFiles(
  prefix: string, components: readonly string[],
  { routeStyles, routeScripts }: { readonly routeStyles?: RouteStyles; readonly routeScripts?: RouteScripts },
  nonce: string | undefined,
): string {
  if (components.length === 0) return prefix;
  if (routeScripts === undefined || nonce !== undefined) {
    return withRouteScripts(withRouteStyles(prefix, components, routeStyles), components, routeScripts, nonce);
  }

  let last = linked.get(routeScripts);
  if (last === undefined || last.prefix !== prefix || last.styles !== routeStyles) {
    linked.set(routeScripts, last = { prefix, styles: routeStyles, made: new Map() });
  }
  const key = components.length === 1 ? components[0]! : components.join('\n');
  let made = last.made.get(key);
  if (made === undefined) {
    made = withRouteScripts(withRouteStyles(prefix, components, routeStyles), components, routeScripts, nonce);
    last.made.set(key, made);
  }
  return made;
}

const MODULE_SCRIPT = /<script\b[^>]*\btype\s*=\s*["']?module\b/i;

/**
 * `prefix` with a `modulepreload` link for the scripts of the given route components. The browser
 * asks for them only once the page's own script has run and matched the route, a round trip after
 * it could have: on a slow network the page answers clicks that much later. A page that loads no
 * script gets none. `nonce` is the page's, which a policy may ask of a preload as of a script.
 */
export function withRouteScripts(
  prefix: string, components: readonly string[], scripts: RouteScripts | undefined, nonce: string | undefined,
): string {
  if (scripts === undefined || components.length === 0 || !MODULE_SCRIPT.test(prefix)) return prefix;

  const hrefs = new Set<string>();
  for (const component of components) {
    for (const href of scripts[component] ?? []) {
      // The page's script and what the template preloads for it.
      if (!prefix.includes(`"${escapeAttribute(href)}"`)) hrefs.add(href);
    }
  }
  // As the build's own preloads are written: the same `crossorigin`, or the file is fetched twice.
  const attributes = nonce === undefined ? '' : ` nonce="${escapeAttribute(nonce)}"`;
  const links = [...hrefs].map((href) => `<link rel="modulepreload" crossorigin href="${escapeAttribute(href)}"${attributes}>`).join('');
  const head = /<\/head\s*>/i.exec(prefix);
  return head === null ? prefix + links : prefix.slice(0, head.index) + links + prefix.slice(head.index);
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
