/**
 * What `@auwla/vite` loads from this package when an app's config says `universal: true`
 * (`packages/vite/src/universal.ts`): the universal components for the web build, and the native
 * build, which `vite build` runs after the web build.
 */
export { buildNative } from './native-build.ts';
export { universalWeb as webLanguage } from './web.ts';
