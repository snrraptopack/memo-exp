import { define } from "../define";
import { database } from "../database/db";


export const db = define.service('database', database);
export const instance = define.service('instance', () => {
  return process.env.SYNC_BOARD_INSTANCE ?? crypto.randomUUID().slice(0, 8);
});
