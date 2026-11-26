import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { mount } from '@auwla/runtime';
import { createLabFetch } from './api';
import { SuspensionLabApp } from './SuspensionLabApp';
import './styles.css';

const data = createDataRuntime({ fetch: createLabFetch() });
setActiveDataRuntime(data);

mount('root', SuspensionLabApp);
