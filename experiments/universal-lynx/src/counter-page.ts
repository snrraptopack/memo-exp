/** The counter app's page: the shared counter fixture, compiled for Lynx. */
import { App } from '../.auwla/counter/App.auwla';
import { exerciseCounters } from './counter-probe';
import { startPage } from './page';

startPage({ name: 'counter', App, probe: exerciseCounters });
