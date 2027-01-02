import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import typescript from '@shikijs/langs/typescript';
import darkPlus from '@shikijs/themes/dark-plus';
import { readFileSync } from 'node:fs';
import vsctm from 'vscode-textmate';
import { createAuwlaGrammar } from '../../packages/jsx-plus/src/editor/grammar';
import type { EditorState } from '../src/film/data';

/** How many lines of a file the film's editor shows before it scrolls. */
const SHOWN_LINES = 12;
/** What an editor types by itself after the opening one. */
const PAIRS: Record<string, string> = { '{': '}', '(': ')', '[': ']', "'": "'", '"': '"' };
/** The theme's color for a mistake, and the one for plain text. */
const MISTAKE = '#F44747';
const PLAIN = '#D4D4D4';

/** The one clock of the film, in seconds, and dice that fall the same way in every build. */
export class Clock {
  now = 0;
  private seed = 7;

  get time(): number {
    return round(this.now);
  }

  wait(seconds: number): void {
    this.now += seconds;
  }

  dice(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Colors code as VS Code does. Each different line is kept once, as HTML. */
export class Painter {
  readonly lines = [''];
  readonly colors: string[] = [];
  private readonly places = new Map([['', 0]]);
  private readonly painted = new Map<string, number[]>();

  private constructor(private readonly syntax: Awaited<ReturnType<typeof createHighlighterCore>>) {}

  static async open(): Promise<Painter> {
    const tsx = readFileSync(
      new URL('../../packages/jsx-plus/editor-assets/vendor/TypeScriptReact.tmLanguage', import.meta.url),
      'utf8',
    );
    const grammar = createAuwlaGrammar(vsctm.parseRawGrammar(tsx, 'TypeScriptReact.tmLanguage'));
    return new Painter(await createHighlighterCore({
      themes: [darkPlus],
      langs: [typescript, { ...grammar, name: 'auwla' } as never],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    }));
  }

  /** The place in `lines` of each line of a file. */
  paint(file: string, text: string): number[] {
    const key = `${file}\0${text}`;
    let places = this.painted.get(key);
    if (!places) {
      const lang = file.endsWith('.ts') ? 'typescript' : 'auwla';
      const tokens = this.syntax.codeToTokensBase(text, { lang, theme: 'dark-plus' });
      places = tokens.map((line) => this.place(line.map((token) => this.html(token.content, token.color!)).join('')));
      this.painted.set(key, places);
    }
    return places;
  }

  hasMistake(place: number): boolean {
    return this.lines[place]!.includes(`class=k${this.colors.indexOf(MISTAKE)}>`);
  }

  /** The same line, with what looks like a mistake in the color of plain text. */
  withoutMistake(place: number): number {
    return this.place(this.lines[place]!.replaceAll(
      `class=k${this.colors.indexOf(MISTAKE)}>`,
      `class=k${this.colors.indexOf(PLAIN)}>`,
    ));
  }

  private html(content: string, color: string): string {
    let index = this.colors.indexOf(color);
    if (index < 0) {
      index = this.colors.push(color) - 1;
    }
    const text = content.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return content.trim() ? `<i class=k${index}>${text}</i>` : content;
  }

  private place(html: string): number {
    let place = this.places.get(html);
    if (place === undefined) {
      place = this.lines.push(html) - 1;
      this.places.set(html, place);
    }
    return place;
  }
}

interface OpenFile {
  text: string;
  caret: number;
  /** How many lines are scrolled away. */
  scroll: number;
  dirty: boolean;
  /** The colors of each line when the file was last saved. */
  saved: Map<string, number>;
  /** The last colors of each line that held no mistake. */
  clean: Map<string, number>;
}

/** An editor someone types in. Every key is one more entry in `states`. */
export class Editor {
  readonly states: EditorState[] = [];
  /** Keys a second. */
  speed = 17;
  private readonly files = new Map<string, OpenFile>();
  private name = '';

  constructor(private readonly clock: Clock, private readonly painter: Painter) {}

  get file(): OpenFile {
    return this.files.get(this.name)!;
  }

  open(name: string): void {
    this.name = name;
    if (!this.files.has(name)) {
      this.files.set(name, { text: '', caret: 0, scroll: 0, dirty: false, saved: new Map(), clean: new Map() });
    }
    this.show();
  }

  /** Types what an editor leaves to the person: closing brackets, closing tags and indents come by themselves. */
  type(text: string): void {
    for (const key of text) {
      let pause = (0.55 + this.clock.dice() * 0.9) / this.speed;
      if (key === '\n') {
        pause += 1.3 / this.speed;
      }
      if (' (.'.includes(key)) {
        pause += 0.4 / this.speed;
      }
      this.clock.wait(pause);
      this.press(key);
      this.show();
    }
  }

  /** Types the first letters, shows the editor's suggestions, and takes `word`. */
  suggest(letters: string, word: string, kind: string, others: [kind: string, word: string][] = []): void {
    let typed = '';
    for (const letter of letters) {
      this.clock.wait((0.7 + this.clock.dice() * 0.7) / this.speed);
      this.put(letter);
      typed += letter;
      const list = ([[kind, word], ...others] as [string, string][])
        .filter(([, name]) => name === word || name.toLowerCase().startsWith(typed.toLowerCase()));
      this.show({ p: [typed.length, list] });
    }
    this.clock.wait(0.28);
    const file = this.file;
    file.text = file.text.slice(0, file.caret - letters.length) + word + file.text.slice(file.caret);
    file.caret += word.length - letters.length;
    this.show();
  }

  /** Puts the caret before or after a piece of the file. */
  goTo(piece: string, side: 'before' | 'after' = 'after'): void {
    const at = this.find(piece);
    this.file.caret = side === 'after' ? at + piece.length : at;
    this.clock.wait(0.22);
    this.show();
  }

  /** To the end of the line. */
  end(): void {
    this.toLineEnd();
    this.clock.wait(0.09);
    this.show();
  }

  /** To the end of the next line. */
  down(): void {
    this.toLineEnd();
    this.file.caret++;
    this.end();
  }

  /** To the top of the file, with an empty line opened above it. */
  top(): void {
    this.file.caret = 0;
    this.file.scroll = 0;
    this.clock.wait(0.3);
    this.show();
    this.clock.wait(0.3);
    this.put('\n\n', 0);
    this.show();
  }

  /** Selects a piece of the file, and removes it. */
  cut(piece: string): void {
    const file = this.file;
    const from = this.find(piece);
    const to = from + piece.length;
    file.caret = to;
    this.clock.wait(0.25);
    this.show({ s: [this.position(from), this.position(to)] });
    this.clock.wait(0.35);
    file.text = file.text.slice(0, from) + file.text.slice(to);
    file.caret = from;
    file.dirty = true;
    this.show();
  }

  /** A coding agent changes a piece of the file, all at once. The new code stays marked until the next key. */
  change(piece: string, by: string): void {
    const file = this.file;
    const from = this.find(piece);
    file.text = file.text.slice(0, from) + by + file.text.slice(from + piece.length);
    file.caret = from + by.length;
    this.show({ s: [this.position(from), this.position(from + by.length)] });
  }

  /** Saves the file as `want`. What was typed must be the same code; only semicolons may differ. */
  save(want: string): void {
    const file = this.file;
    const plain = (text: string) => text.replace(/;/g, '').replace(/[ \t]+$/gm, '').trim();
    if (plain(file.text) !== plain(want)) {
      throw new Error(`What was typed differs from the saved file:\n${file.text}\n---\n${want}`);
    }
    const lines = want.split('\n');
    const line = Math.min(this.position(file.caret)[0], lines.length - 1);
    file.text = want;
    file.caret = lines.slice(0, line).join('\n').length + (line ? 1 : 0) + lines[line]!.length;
    file.dirty = false;
    const shades = this.painter.paint(this.name, want);
    file.saved = new Map(lines.map((text, index) => [text, shades[index]!]));
    this.clock.wait(0.3);
    this.show();
  }

  /** Looks at the file's first lines, with the caret left at its end. */
  rest(): void {
    this.file.caret = this.file.text.length;
    this.file.scroll = 0;
    this.states.at(-1)!.y = 0;
  }

  private find(piece: string): number {
    const at = this.file.text.indexOf(piece);
    if (at < 0) {
      throw new Error(`Not in the file: ${piece}\n${this.file.text}`);
    }
    return at;
  }

  private toLineEnd(): void {
    const end = this.file.text.indexOf('\n', this.file.caret);
    this.file.caret = end < 0 ? this.file.text.length : end;
  }

  private position(at: number): [line: number, column: number] {
    const before = this.file.text.slice(0, at);
    return [before.split('\n').length - 1, at - before.lastIndexOf('\n') - 1];
  }

  private put(text: string, caret = text.length): void {
    const file = this.file;
    file.text = file.text.slice(0, file.caret) + text + file.text.slice(file.caret);
    file.caret += caret;
    file.dirty = true;
  }

  private press(key: string): void {
    const file = this.file;
    const next = file.text[file.caret] ?? '\n';
    const previous = file.text[file.caret - 1] ?? '\n';
    const start = file.text.lastIndexOf('\n', file.caret - 1) + 1;
    const line = file.text.slice(start, file.caret);
    const indent = /^ */.exec(line)![0];

    if (key === '\n') {
      if (!line.trim()) {
        file.text = file.text.slice(0, start) + file.text.slice(file.caret);
        file.caret = start;
        this.put('\n' + indent);
        return;
      }
      const inBrackets = '{(['.includes(previous) && PAIRS[previous] === next;
      const inTag = previous === '>' && file.text.startsWith('</', file.caret);
      if (inBrackets || inTag) {
        this.put(`\n${indent}  \n${indent}`, indent.length + 3);
      } else {
        this.put('\n' + indent);
      }
      return;
    }

    if (key === next && ')}]\'"'.includes(key)) {
      file.caret++;
      return;
    }

    const tag = key === '>' && this.name.endsWith('.auwla') ? /<([a-z]\w*)[^<>]*$/.exec(line) : null;
    if (tag && !line.endsWith('/')) {
      this.put(`></${tag[1]}>`, 1);
    } else if (PAIRS[key] && /[\s)}\]<>;,]/.test(next)) {
      this.put(key + PAIRS[key], 1);
    } else {
      this.put(key);
    }
  }

  private show(more: Partial<EditorState> = {}): void {
    const file = this.file;
    const caret = this.position(file.caret);
    const count = file.text.split('\n').length;
    if (caret[0] > file.scroll + SHOWN_LINES - 1) {
      file.scroll = caret[0] - SHOWN_LINES + 1;
    }
    if (caret[0] < file.scroll + 2) {
      file.scroll = Math.max(0, caret[0] - 2);
    }
    file.scroll = Math.max(0, Math.min(file.scroll, count - SHOWN_LINES));
    this.states.push({
      t: this.clock.time,
      f: this.name,
      l: this.shades(caret[0]),
      c: caret,
      y: file.scroll,
      ...(file.dirty ? { d: 1 } : {}),
      ...more,
    });
  }

  /** While a tag is half typed, the other lines keep the colors they had, as in a real editor. */
  private shades(caretLine: number): number[] {
    const { text, saved, clean } = this.file;
    const lines = text.split('\n');
    return this.painter.paint(this.name, text).map((place, index) => {
      const line = lines[index]!;
      const before = index === caretLine ? undefined : saved.get(line);
      if (before !== undefined) {
        return before;
      }
      if (this.painter.hasMistake(place)) {
        return clean.get(line) ?? this.painter.withoutMistake(place);
      }
      clean.set(line, place);
      return place;
    });
  }
}
