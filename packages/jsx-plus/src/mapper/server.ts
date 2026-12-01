import { startMapper } from './transport';

// Answer initialize before loading the checker. TypeScript gives initialize five seconds.
startMapper(async () => {
  const { CheckingProject } = await import('./project');
  return new CheckingProject();
});
