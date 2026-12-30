/** What a page makes its random numbers from. It gets that as it starts and never asks (`desktop/host-calls.js`). */
import { randomBytes } from 'node:crypto';

export const state = () => [...randomBytes(32)];

export const methods = {};
