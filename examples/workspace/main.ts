import { mount } from '@auwla/runtime';
import { installWorkspaceApi } from './api';
import { WorkspaceApp } from './WorkspaceApp';
import './styles.css';

installWorkspaceApi();
mount('root', WorkspaceApp);
