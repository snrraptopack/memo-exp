import { mount } from '@auwla/runtime';
import { App } from './App.auwla';
import  "./theme.auwla"

// Mounts the app into `<div id="root">`. With a server, it adopts the page the server rendered.
mount('root', App);

if (import.meta.hot) {
  void import('@auwla/devtools').then(({ startDevtools }) => {
    startDevtools();
  });
}
