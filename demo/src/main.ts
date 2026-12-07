import { mount } from '@auwla/runtime';
import { startDevtools } from '@auwla/devtools';
import { App } from './App.auwla';
import  "./theme.auwla"

// Mounts the app into `<div id="root">`. With a server, it adopts the page the server rendered.
mount('root', App);

// The devtools, in development only: a production build leaves them out.
if (import.meta.env.DEV) startDevtools();
