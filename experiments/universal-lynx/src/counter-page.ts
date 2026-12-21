/**
 * The counter app's page: the shared counter fixture, compiled for Lynx.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app.
 */
// The page first: it brings the web platform the app's modules expect (`page.ts`).
import { runBackground, renderPage } from './page';
import { App } from '../.auwla/counter/App.auwla';
import { exerciseCounters } from './counter-probe';

if (__MAIN_THREAD__) {
  renderPage({ name: 'counter', App, checks: { exercise: exerciseCounters } });
}

if (__BACKGROUND__) {
  runBackground('counter');
}
