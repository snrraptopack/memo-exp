import { fromMarkdown, type Extension as MarkdownExtension } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { Node, Root, RootContent } from 'mdast';
import type { Construct, Extension as TokenExtension, State } from 'micromark-util-types';

interface RegionNode extends Node {
  readonly type: 'auwlaDocumentRegion';
  children?: RootContent[];
}

declare module 'mdast' {
  interface BlockContentMap {
    auwlaDocumentRegion: RegionNode;
  }

  interface PhrasingContentMap {
    auwlaDocumentRegion: RegionNode;
  }

  interface RootContentMap {
    auwlaDocumentRegion: RegionNode;
  }
}

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    auwlaDocumentRegion: 'auwlaDocumentRegion';
  }
}

interface Placeholder {
  readonly length: number;
  readonly block: boolean;
}

// Only recorded offsets can begin a placeholder, even when the source contains this character.
export const REGION_CHARACTER = '\uE000';
const REGION_CODE = REGION_CHARACTER.charCodeAt(0);
const markdownOnly = gfm();
const markdownTree = gfmFromMarkdown();
const regionsToTree: MarkdownExtension = {
  enter: {
    auwlaDocumentRegion(token) {
      this.enter({ type: 'auwlaDocumentRegion' }, token);
    },
  },
  exit: {
    auwlaDocumentRegion(token) {
      this.exit(token);
    },
  },
};

function regionTokens(placeholders: ReadonlyMap<number, Placeholder>): TokenExtension {
  function construct(block: boolean): Construct {
    return {
      tokenize(effects, ok, nok) {
        const placeholder = placeholders.get(this.now().offset);
        let remaining = placeholder?.length ?? 0;

        const consume: State = (code) => {
          if (remaining === 0) {
            effects.exit('auwlaDocumentRegion');
            return ok(code);
          }

          if (code !== REGION_CODE) {
            return nok(code);
          }

          effects.consume(code);
          remaining--;
          return consume;
        };

        return (code) => {
          if (placeholder === undefined || (block && !placeholder.block) || code !== REGION_CODE) {
            return nok(code);
          }

          effects.enter('auwlaDocumentRegion');
          return consume(code);
        };
      },
    };
  }

  return {
    flow: { [REGION_CODE]: construct(true) },
    text: { [REGION_CODE]: construct(false) },
  };
}

export function markdown(source: string, placeholders?: ReadonlyMap<number, Placeholder>, inline = false): Root {
  const disabled = ['htmlFlow', 'htmlText', 'codeIndented'];
  if (inline) {
    disabled.push('blockQuote', 'codeFenced', 'headingAtx', 'headingSetext', 'list', 'table', 'thematicBreak');
  }

  return fromMarkdown(source, {
    extensions: [markdownOnly, { disable: { null: disabled } }, ...(placeholders ? [regionTokens(placeholders)] : [])],
    mdastExtensions: [markdownTree, regionsToTree],
  });
}
