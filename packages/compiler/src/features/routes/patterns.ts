/**
 * Route patterns as the compiler checks them (`wiki/compiler/routes.md`, "Patterns"). Matching
 * itself belongs to the router (`packages/router/src/path.ts`); these are the rules a pattern
 * written in `route="…"` or `route-to` must follow before it gets there.
 */

import type { Explanation } from '../../core/diagnostics';

const PARAMETER = /^:([A-Za-z_$][A-Za-z0-9_$]*)$/;

/** A pattern's segments, without empty ones. */
function segments(pattern: string): string[] {
  return pattern.split('/').filter(Boolean);
}

/**
 * The pattern, normalized (no trailing `/` except the root), or the reason it is not one:
 * it starts with `/`, has no query, hash or empty segment, a `*` only at the end, and each
 * `:name` once.
 */
export function checkPattern(pattern: string): { pattern: string } | { error: Explanation } {
  const error = (what: string, why: string, fix: string, before: string, after: string) => ({
    error: { what, why, fix, example: { before, after }, code: 'AW-R001' },
  });
  if (!pattern.startsWith('/')) {
    return error(`The route '${pattern}' doesn't start with '/'`,
      'A route is matched against the whole path of the URL, which always starts with \'/\'.',
      'Start the route with \'/\'. Inside another route it is still added to that route\'s path.',
      `route="${pattern}"`, `route="/${pattern.replace(/^\.?\/*/, '')}"`);
  }
  if (pattern.includes('?') || pattern.includes('#')) {
    const path = pattern.replace(/[?#].*$/, '') || '/';
    return error(`The route '${pattern}' has a query or hash`,
      'A route matches only the path; the query and hash change without choosing another page.',
      'Leave them out of the route, and read them from the URL in the page instead.',
      `route="${pattern}"`, `route="${path}"`);
  }
  if (pattern.includes('//')) {
    return error(`The route '${pattern}' has an empty part ('//')`,
      'Each part between slashes has to name something to match, and an empty one matches nothing a URL would have.',
      'Remove the extra slash.',
      `route="${pattern}"`, `route="${pattern.replace(/\/{2,}/g, '/')}"`);
  }

  const trimmed = pattern.replace(/\/+$/, '');
  const normalized = trimmed === '' ? '/' : trimmed;
  const names = new Set<string>();
  const parts = segments(normalized);

  for (const [index, segment] of parts.entries()) {
    if (segment === '*') {
      if (index !== parts.length - 1) {
        return error(`The route '${pattern}' has a '*' before its end`,
          '\'*\' matches the rest of the path, so nothing after it could ever match.',
          'Put \'*\' last, or use a named part such as \':section\' to match one part in the middle.',
          `route="${pattern}"`, `route="${parts.slice(0, index).map((part) => `/${part}`).join('')}/:section/${parts.slice(index + 1).join('/')}"`);
      }
      continue;
    }
    if (!segment.startsWith(':')) continue;
    const match = PARAMETER.exec(segment);
    if (match === null) {
      return error(`The route '${pattern}' has the part '${segment}', which isn't a valid parameter name`,
        'A parameter after \':\' becomes a property of the route\'s params, so it has to be a JavaScript name: letters, digits, \'_\' or \'$\', not starting with a digit.',
        'Name the parameter with letters, digits or \'_\'. To match text such as \'.json\' after it, read the whole part and split it in the page.',
        `route="${pattern}"`, `route="${pattern.replace(segment, ':id')}"`);
    }
    if (names.has(match[1]!)) {
      return error(`The route '${pattern}' uses the parameter ':${match[1]}' twice`,
        'Each parameter becomes one property of the route\'s params, so a second one would overwrite the first.',
        'Give each parameter its own name.',
        `route="${pattern}"`, `route="${pattern.replace(new RegExp(`(.*):${match[1]}`), `$1:${match[1]}2`)}"`);
    }
    names.add(match[1]!);
  }

  return { pattern: normalized };
}

/** The parameter names a pattern captures, `*` included, in order. */
export function parameterNames(pattern: string): string[] {
  return segments(pattern).flatMap((segment) => {
    if (segment === '*') return ['*'];
    return segment.startsWith(':') ? [segment.slice(1)] : [];
  });
}

/** A child pattern under its parent's full pattern: `/` is the parent's own path. */
export function joinPatterns(parent: string, child: string): string {
  if (child === '/') return parent;
  return parent === '/' ? child : `${parent}${child}`;
}

/** Whether a pattern ends in a catch-all, which can have no child routes. */
export function isCatchAll(pattern: string): boolean {
  return pattern === '/*' || pattern.endsWith('/*');
}

/** The shape two patterns share when the router could not tell them apart (`/a/:x`, `/a/:y`). */
export function signatureOf(pattern: string): string {
  return `/${segments(pattern).map((segment) => {
    if (segment === '*') return '*';
    return segment.startsWith(':') ? ':param' : segment;
  }).join('/')}`;
}
