import { expect, it } from 'bun:test';
import { mapBrowserImports } from './browser';

it('names local blob dependencies without changing matching text or runtime imports', () => {
  const output = {
    './App.tsx': `import { Child } from "./ui/Child";
export const note = 'import "./ui/Child"';
export * from "./data.js";`,
    './ui/Child.auwla': `import "@auwla/runtime";
import "./Child.auwla.css";
export const load = () => import("../App.tsx");`,
    './data.ts': 'export const n = 1;',
  };
  const css = { './ui/Child.auwla.css': 'p {}' };
  const result = mapBrowserImports({ output, css }, path => 'aw/' + path.slice(2));
  expect(result['./App.tsx']).toBe(`import { Child } from "aw/ui/Child.auwla";
export const note = 'import "./ui/Child"';
export * from "aw/data.ts";`);
  expect(result['./ui/Child.auwla']).toBe(`import "@auwla/runtime";
import "aw/ui/Child.auwla.css";
export const load = () => import("aw/App.tsx");`);
  expect(output['./App.tsx']).toStartWith('import { Child } from "./ui/Child"');
});
