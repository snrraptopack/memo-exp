import { z } from 'zod';

export const roomName = z.string().min(1).max(50).regex(/^[a-z0-9-]+$/);
export const entryText = z.string().trim().min(1).max(400);
