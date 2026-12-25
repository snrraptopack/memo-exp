/**
 * The application as a build for Bun hands it to its host: with the build's files and pages, and its
 * WebSockets (`serverApplicationModule`, `packages/compiler/src/server/application.ts`).
 */
import { integrateApplication } from '@auwla/server';
import { attachBunSockets } from '@auwla/server/ws-bun';
import app, { functions } from './app';

export default attachBunSockets(integrateApplication(app, {
  routes: functions as never, document: () => undefined, assets: () => undefined,
}), []);
