/**
 * The todo app's page: the shared todo fixture, compiled for Lynx.
 *
 * Each thread's build keeps only its own branch (`page.ts`), so only the main thread's build
 * contains the app.
 */
import { App } from '../.auwla/todo/App.auwla';
import { exerciseTodos, reopenedTodos } from './todo-probe';
import { forwardMessages, renderPage } from './page';

if (__MAIN_THREAD__) {
  renderPage({ name: 'todo', App, checks: { exercise: exerciseTodos, reopened: reopenedTodos } });
}

if (__BACKGROUND__) {
  forwardMessages('todo');
}
