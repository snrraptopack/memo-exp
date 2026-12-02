import { requireStaff } from '#server/auth/guards';

export const middleware = [requireStaff];
