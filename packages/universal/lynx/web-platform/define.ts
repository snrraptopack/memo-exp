/** Make `value` the global `name`, if the thread does not have one. */
export function defineMissing(name: string, value: unknown): void {
  const scope = globalThis as Record<string, unknown>;
  if (scope[name] !== undefined) {
    return;
  }

  // Like the browser's own globals: writable and configurable, but not listed when enumerated.
  Object.defineProperty(scope, name, { value, writable: true, configurable: true, enumerable: false });
}
