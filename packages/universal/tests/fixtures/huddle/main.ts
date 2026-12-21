// The web build's entry: the server has rendered the app into #root, and the browser takes it over.
import { mount } from '@auwla/runtime';
import { App } from './src/App.auwla';

mount('root', App);
