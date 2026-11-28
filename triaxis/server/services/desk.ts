import { define } from '../define';
import { triaxisDatabase } from '../database/sqlite';

export const desk = define.service('desk', triaxisDatabase);
