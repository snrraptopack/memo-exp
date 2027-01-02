import { startDevtools } from '@auwla/devtools';
import { mount } from '@auwla/runtime';
import { App } from './App.auwla';
import './style.css';

mount('root', App);
if (import.meta.env.DEV) startDevtools();
