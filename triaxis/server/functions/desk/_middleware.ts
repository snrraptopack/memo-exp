import { requireStaff } from '../../auth/guards';

export const middleware = [requireStaff];
