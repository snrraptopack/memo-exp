/** What must be there before any other module of the page runs, as many make their maps while they load. */
import { installWeakMap } from './weak-map';

installWeakMap();
