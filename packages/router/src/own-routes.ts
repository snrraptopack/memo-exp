/**
 * Runtimes created with routes of their own (`createRouteRuntime({ routes })` or `{ resolver }`).
 * A compiled route table is replayed onto every runtime activated after it installs
 * (`active-runtime.ts`), so each server request resolves against the application's routes; a
 * runtime given its own routes keeps them instead.
 */
const runtimesWithOwnRoutes = new WeakSet<object>();

export function noteOwnRoutes(runtime: object): void {
  runtimesWithOwnRoutes.add(runtime);
}

export function hasOwnRoutes(runtime: object): boolean {
  return runtimesWithOwnRoutes.has(runtime);
}

/**
 * Runtimes created with a base of their own (`createRouteRuntime({ basePath })`). The application's
 * base is replayed like its table; a runtime given one keeps it. A server gives each request's
 * runtime its application's base, so another application in the process cannot change it.
 */
const runtimesWithOwnBasePath = new WeakSet<object>();

export function noteOwnBasePath(runtime: object): void {
  runtimesWithOwnBasePath.add(runtime);
}

export function hasOwnBasePath(runtime: object): boolean {
  return runtimesWithOwnBasePath.has(runtime);
}
