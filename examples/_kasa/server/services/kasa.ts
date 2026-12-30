import { env } from 'cloudflare:workers';
import { Kasa } from '../store/kasa';
import { define } from '../define';

/**
 * Kasa's data, read by server functions as `context.services.kasa`: D1 (`DB`) for people,
 * chats, messages, stories and calls, and R2 (`MEDIA`) for uploaded files. Both bindings are
 * declared in cloudflare.config.ts.
 */
export const kasa = define.service('kasa', () => new Kasa(env.DB, env.MEDIA));
