import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { mount } from '@auwla/runtime';
import { App } from './App';
import { createDemoFetch } from './data/transport';
import './styles.css';

// Demo-only transport injection: no global fetch replacement or remote service.
const data = createDataRuntime({ fetch: createDemoFetch() });
setActiveDataRuntime(data);
mount('root', App);
