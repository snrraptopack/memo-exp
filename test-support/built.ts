/** Reading what a tool built, minified or not. */

/**
 * The code of the component that clones the template holding `marker`, from its `function` to the
 * clone, or undefined when no such template is found. Minifiers rename and requote, but keep the
 * template's strings, the method names and the `function` of a component (`defineComponent` takes
 * it by name).
 */
export function setupBeforeClone(code: string, marker: string): string | undefined {
  const at = code.indexOf(marker);
  if (at === -1) return undefined;
  // `var _template = createTemplateCache([["svg", ["viewBox", "0 0 2 2"` or `T=i([["svg",[…`
  const template = /([\w$]+)\s*=\s*[\w$.]+\(\[\[[^=]*$/.exec(code.slice(Math.max(0, at - 200), at))?.[1];
  if (template === undefined) return undefined;
  const escaped = template.replace(/\$/g, '\\$');
  const clone = new RegExp(`\\(${escaped}[,)]`).exec(code.slice(at));
  if (clone === null) return undefined;
  const end = at + clone.index;
  return code.slice(code.lastIndexOf('function', end), end);
}
