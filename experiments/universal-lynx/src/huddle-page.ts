/**
 * Huddle's page: the shared full-stack fixture's client, compiled for Lynx. It talks to the app's
 * server (`--server`, or `AUWLA_SERVER` for a phone) through the page's network, and moves
 * between its pages with the router.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app and the router.
 */
// The page first: it brings the web platform the app's modules expect (`page.ts`).
import { runBackground, renderPage } from './page';
import { App } from '../.auwla/huddle/src/App.auwla';
import { startRouter } from './router';
import { huddleChecks } from './huddle-probe';
import { pageNetwork } from './network/main-thread';
import { serveNetwork } from './network/background';

if (__MAIN_THREAD__) {
  renderPage({ name: 'huddle', App, checks: huddleChecks, router: startRouter, network: pageNetwork });
}

if (__BACKGROUND__) {
  runBackground('huddle', { network: serveNetwork });
}
