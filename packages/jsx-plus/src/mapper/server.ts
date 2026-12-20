import { listenMapper } from './transport';

// TypeScript gives initialize five seconds. The checker loads when the first
// project opens, so startup depends only on the protocol transport.
let checking: Promise<typeof import('./project')> | undefined;

listenMapper(async () => {
  checking ??= import('./project');
  const { CheckingProject } = await checking;
  return new CheckingProject();
});
