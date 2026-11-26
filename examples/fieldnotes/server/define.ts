import { createDefine } from '@auwla/server';

export const define = createDefine<{
  requestId: string;
  visitor: string;
}>();
