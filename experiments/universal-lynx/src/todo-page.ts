/**
 * The todo app's page: the shared todo fixture, compiled for Lynx.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app.
 */
// The page first: it brings the web platform the app's modules expect (`page.ts`).
import { runBackground, renderPage } from './page';
import { App } from '../.auwla/todo/App.auwla';
import { exerciseTodos, reopenedTodos } from './todo-probe';

if (__MAIN_THREAD__) {
  renderPage({ name: 'todo', App, checks: { exercise: exerciseTodos, reopened: reopenedTodos } });
}

if (__BACKGROUND__) {
  runBackground('todo');
}
