/**
 * What `@auwla/vite` loads from this package when an app's config says `universal: true`
 * (`packages/vite/src/universal.ts`): the universal components for the web build, and the native
 * build, which `vite build` runs after the web build.
 */
import { buildNative as buildBundle, type NativeBuild, type NativeBuildOptions } from './build/native-build.ts';
import { readNativeConfig } from './build/native-config.ts';

export { universalWeb as webLanguage } from './web.ts';

/**
 * The app's Lynx bundle, as `auwla build` makes it: with the deployed server its
 * `native.config.ts` names built in, for a host that names none itself.
 */
export async function buildNative(options: NativeBuildOptions): Promise<NativeBuild> {
  const { leaveOut, keepData, server } = await readNativeConfig(options.root);
  return await buildBundle({ leaveOut, keepData, ...(server === undefined ? {} : { serverURL: server }), ...options });
}
