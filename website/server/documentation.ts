import {
  documentJson,
  homeSamplesJson,
  navigationJson,
  searchSectionsJson,
} from 'virtual:auwla-website/docs';
import type { HomeSampleName } from '../scripts/home-samples';
import type { PartId } from '../src/docs/parts';

type LocalPath = `/${string}`;

interface DocLink {
  path: LocalPath;
  title: string;
}

interface DocGroup {
  title: string;
  part: PartId;
  pages: DocLink[];
}

interface SearchSection {
  path: LocalPath;
  title: string;
  heading: string;
  paragraphs: string[];
  text: string;
}

export interface RenderedDocument {
  path: string;
  title: string;
  /** The title as HTML, and the page's first paragraph. Both stand on its band. */
  heading: string;
  lead: string;
  description: string;
  section: string;
  source: string;
  minutes: number;
  headings: { id: string; title: string }[];
  html: string;
  previous: DocLink | undefined;
  next: DocLink | undefined;
}

/** A piece of code on the home page. A line with a name can be lit by the demo beside it. */
export interface CodeSample {
  file: string;
  lines: { name: string; html: string }[];
}

export type HomeSamples = Record<HomeSampleName, CodeSample>;

let cachedNavigation: DocGroup[] | undefined;
let cachedHomeSamples: HomeSamples | undefined;
let cachedSearchSections: SearchSection[] | undefined;
const cachedDocuments = new Map<string, RenderedDocument>();

export function getDocumentationNavigation(): DocGroup[] {
  cachedNavigation ??= JSON.parse(navigationJson) as DocGroup[];
  return cachedNavigation;
}

export function getHomeSamplesData(): HomeSamples {
  cachedHomeSamples ??= JSON.parse(homeSamplesJson) as HomeSamples;
  return cachedHomeSamples;
}

export function getDocument(pathname: string): RenderedDocument | null {
  const path = pathname.replace(/\/$/, '');
  const existing = cachedDocuments.get(path);
  if (existing !== undefined) return existing;
  const raw = documentJson[path];
  if (raw === undefined) return null;
  const parsed = JSON.parse(raw) as RenderedDocument;
  cachedDocuments.set(path, parsed);
  return parsed;
}

export function searchDocumentation(input: string) {
  const query = input.trim().toLowerCase().slice(0, 120);
  if (query.length < 2) {
    return [];
  }

  cachedSearchSections ??= JSON.parse(searchSectionsJson) as SearchSection[];
  const words = [...new Set(query.split(/\s+/))];
  const results = cachedSearchSections.flatMap((section) => {
    const title = section.title.toLowerCase();
    const heading = section.heading.toLowerCase();
    const match = (word: string) => title.includes(word) || heading.includes(word) || section.text.includes(word);
    if (!words.every(match)) {
      return [];
    }

    const titleScore = title.includes(query) ? (section.heading ? 12 : 30) : 0;
    const headingScore = heading.includes(query) ? 24 : 0;
    const wordScore = words.reduce((score, word) => {
      if (heading.includes(word)) return score + 5;
      return score + (title.includes(word) ? 3 : 1);
    }, 0);

    return [{ section, score: titleScore + headingScore + wordScore }];
  });

  return results.sort((left, right) => right.score - left.score).slice(0, 12).map(({ section }) => {
    const paragraph = section.paragraphs.find((text) => words.some((word) => text.toLowerCase().includes(word)));
    const text = paragraph ?? section.paragraphs[0] ?? '';
    const snippet = text.length > 150 ? text.slice(0, 147) + '…' : text;
    return { path: section.path, title: section.title, heading: section.heading, snippet };
  });
}
