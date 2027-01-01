/** The words of the home page's timeline, in order. The code beside them is in `scripts/home-samples.ts`. */

export interface StopWords {
  id: 'variables' | 'server' | 'live' | 'routing' | 'rendering' | 'deploy';
  /** Its name on the timeline. */
  name: string;
  title: string;
  text: string;
  link: string;
  path: string;
  /** The page is lit in this color while the stop is on screen. */
  color: string;
}

export const STOPS: StopWords[] = [
  {
    id: 'variables',
    name: 'Variables',
    title: 'Variables are state.',
    text: 'Write let and const. Change one, and everything that reads it changes too.',
    link: 'State and derived values',
    path: '/docs/state-and-derived',
    color: '#62b6ff',
  },
  {
    id: 'server',
    name: 'Server functions',
    title: 'Typed server functions.',
    text: 'Write a function on the server and import it in the page. Its types come along, so a wrong call shows before you run it.',
    link: 'Server functions',
    path: '/docs/server-functions',
    color: '#ff8f5a',
  },
  {
    id: 'live',
    name: 'Live data',
    title: 'Reactivity that starts on the server.',
    text: 'A read has a name. A write says which name it changed. Everyone looking at that read gets the new list.',
    link: 'How live data works',
    path: '/docs/server-live',
    color: '#36d27f',
  },
  {
    id: 'routing',
    name: 'Routing',
    title: 'Pages are in the markup.',
    text: 'Give a component a route and it shows at that address. Follow a link, or type an address yourself.',
    link: 'Routing',
    path: '/docs/routing',
    color: '#ff9ec4',
  },
  {
    id: 'rendering',
    name: 'Rendering',
    title: 'The page arrives ready.',
    text: 'The server sends the page with its content in it. What takes longer follows when it is there. Drag through the load.',
    link: 'Server rendering',
    path: '/docs/server-rendering',
    color: '#62b6ff',
  },
  {
    id: 'deploy',
    name: 'Deploy',
    title: 'Runs where you deploy.',
    text: 'One line says where your server runs. The build does the rest.',
    link: 'Deploying',
    path: '/docs/deploying',
    color: '#ffd02e',
  },
];
