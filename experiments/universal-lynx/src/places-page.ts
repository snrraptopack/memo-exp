/**
 * The travel list's page: the shared places fixture, compiled for Lynx.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app.
 */
import { App } from '../.auwla/places/App.auwla';
import { exercisePlaces, layoutPlaces, readPlaces, reopenedPlaces } from './places-probe';
import { forwardMessages, renderPage } from './page';

if (__MAIN_THREAD__) {
  renderPage({
    name: 'places',
    App,
    checks: { exercise: exercisePlaces, layout: layoutPlaces, read: readPlaces, reopened: reopenedPlaces },
  });
}

if (__BACKGROUND__) {
  forwardMessages('places');
}
