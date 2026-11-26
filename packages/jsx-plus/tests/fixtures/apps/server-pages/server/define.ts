import { createDefine } from '@auwla/server';

/** Creates the server functions of this app. */
export const define = createDefine();
// Server functions take `page` from here; the build follows the re-export to the framework's.
export { page } from '@auwla/server';
