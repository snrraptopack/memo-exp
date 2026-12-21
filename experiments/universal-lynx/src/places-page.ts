/**
 * The travel list's page: the shared places fixture, compiled for Lynx.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app.
 */
// The page first: it brings the web platform the app's modules expect (`page.ts`).
import { runBackground, renderPage } from './page';
import { App } from '../.auwla/places/App.auwla';
import { exercisePlaces, layoutPlaces, readPlaces, reopenedPlaces } from './places-probe';

if (__MAIN_THREAD__) {
  renderPage({
    name: 'places',
    App,
    checks: { exercise: exercisePlaces, layout: layoutPlaces, read: readPlaces, reopened: reopenedPlaces },
  });
}

if (__BACKGROUND__) {
  runBackground('places');
}
