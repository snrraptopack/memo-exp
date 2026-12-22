/**
 * Finding elements by a CSS selector, for `querySelector`: a tag, classes, an id and attributes, alone or together
 * (`button.primary[data-kind="send"]`), and several with commas between.
 */

/** The part of an element a selector asks about. */
interface Selected {
  readonly localName: string;
  readonly classList: { contains(name: string): boolean };
  getAttribute(name: string): string | null;
}

const PART = /([a-z][\w-]*|\*)|\.([\w-]+)|#([\w-]+)|\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]/giy;

/** Whether an element is one that `selector` asks for. Throws for a selector with more in it than the above. */
export function matcher(selector: string): (element: Selected) => boolean {
  const alternatives = selector.split(',').map((one) => partsOf(one.trim(), selector));
  return (element) => alternatives.some((parts) => parts.every((part) => part(element)));
}

function partsOf(text: string, whole: string): ((element: Selected) => boolean)[] {
  const parts: ((element: Selected) => boolean)[] = [];
  PART.lastIndex = 0;
  let read = 0;
  while (read < text.length) {
    const found = PART.exec(text);
    if (found === null) {
      break;
    }
    read = PART.lastIndex;
    const [, tag, className, id, attribute, ...values] = found;
    if (tag !== undefined) {
      parts.push((element) => tag === '*' || element.localName === tag.toLowerCase());
    } else if (className !== undefined) {
      parts.push((element) => element.classList.contains(className));
    } else if (id !== undefined) {
      parts.push((element) => element.getAttribute('id') === id);
    } else {
      const wanted = values.find((value) => value !== undefined);
      parts.push((element) => {
        const value = element.getAttribute(attribute!);
        return value !== null && (wanted === undefined || value === wanted);
      });
    }
  }
  if (parts.length === 0 || read < text.length) {
    throw new Error(`auwla: a native page finds elements by a tag, a class, an id or an attribute, and "${whole}" asks for more. Use a \`ref\`.`);
  }
  return parts;
}
