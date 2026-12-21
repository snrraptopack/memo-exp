import { env } from 'cloudflare:workers';
import { define } from '../define';

/** The rooms, read by server functions as `services.rooms`. */
export const rooms = define.service('rooms', () => {
  return {
    /** The room people join with `code`. It may not have been created. */
    withCode(code: string) {
      return env.ROOMS.getByName(code);
    },
  };
});
