import { mount } from '@auwla/runtime';
import { startDevtools } from '@auwla/devtools';
import { App } from './App.auwla';
import './theme.auwla';
import './docs/prose.auwla';

mount('root', App);

// // The devtools, in development only: a production build leaves them out.
// if (import.meta.env.DEV) startDevtools();
