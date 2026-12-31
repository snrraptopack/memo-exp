/** Reading the tags in the text of a drawing, for what writes some of it anew (`words.ts`, `pictures.ts`). */

/** An element that begins, or ends: what closes it, its name, its attributes, and a `/` where it is empty. A new one for each text. */
export function tagPattern(): RegExp {
  return /<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
}

/** The attributes of an element as the text has them, with what its own `style` says over them. */
export function attributesIn(written: string): Map<string, string> {
  const attributes = new Map([...written.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, one, other]) => [name!, one ?? other!.replaceAll('"', '&quot;')]));
  const style = attributes.get('style');
  if (style !== undefined) {
    attributes.delete('style');
    for (const [, name, value] of plainWords(style).matchAll(/(?:^|;)\s*([a-z][\w-]*)\s*:\s*([^;]+)/gi)) {
      attributes.set(name!, value!.replace(/!\s*important\s*$/i, '').trim().replaceAll('"', '&quot;'));
    }
  }
  return attributes;
}

export function writtenAttributes(attributes: ReadonlyMap<string, string>): string {
  return [...attributes].map(([name, value]) => ` ${name}="${value}"`).join('');
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0' };

/** A text of XML as what it says: `A &amp; B`. */
export function plainWords(text: string): string {
  return !text.includes('&') ? text : text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, number?: string, name?: string) => {
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(number);
    return name !== undefined ? NAMED[name] ?? whole : code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}
