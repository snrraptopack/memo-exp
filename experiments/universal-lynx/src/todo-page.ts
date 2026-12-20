/** The todo app's page: the shared todo fixture, compiled for Lynx. */
import { App } from '../.auwla/todo/App.auwla';
import { exerciseTodos } from './todo-probe';
import { startPage } from './page';

startPage({ name: 'todo', App, probe: exerciseTodos });
