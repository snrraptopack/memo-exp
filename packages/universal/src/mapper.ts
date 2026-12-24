import { listenMapper } from '@auwla/jsx-plus/mapper-transport';

let checking: Promise<typeof import('@auwla/jsx-plus/checking-project')> | undefined;
let projection: Promise<typeof import('./language/checking.ts')> | undefined;

listenMapper(async () => {
  checking ??= import('@auwla/jsx-plus/checking-project');
  projection ??= import('./language/checking.ts');

  const [{ CheckingProject, projectForChecking }, { projectUniversalWeb }] = await Promise.all([checking, projection]);
  return new CheckingProject((content, filename) => {
    return projectForChecking(content, filename, projectUniversalWeb);
  });
});
