import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isFile } from './paths';

/** Only an authored module in the browser build can be opened from the inspector. */
export function editorLocation(root: string, modules: ReadonlySet<string>, file: string, line: string | null) {
  if (!modules.has(file) || /[\x00-\x1f]/.test(file)) {
    return null;
  }
  if (line !== null && (!/^[1-9]\d*$/.test(line) || !Number.isSafeInteger(Number(line)))) {
    return null;
  }

  const absolute = resolve(root, file);
  if (!isFile(absolute)) {
    return null;
  }

  const position = line === null ? '' : `:${line}`;
  return {
    file: `${absolute}${position}`,
    vscode: `vscode://file${pathToFileURL(absolute).pathname}${position}`,
  };
}
