/**
 * The application as a build for Node hands it to its host: with the build's files and pages, and its
 * WebSockets (`serverApplicationModule`, `packages/compiler/src/server/application.ts`).
 */
import { integrateApplication } from '@auwla/server';
import { attachNodeSockets } from '@auwla/server/ws-node';
import app, { functions } from './app';

export default attachNodeSockets(integrateApplication(app, {
  routes: functions as never, document: () => undefined, assets: () => undefined,
}), []);
