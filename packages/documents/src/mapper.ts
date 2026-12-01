import { startMapper } from '@auwla/jsx-plus/mapper-transport';

startMapper(async () => {
  const { checkDocument } = await import('./checking');
  return { transform: checkDocument };
});
