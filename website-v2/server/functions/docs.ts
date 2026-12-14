import { define } from '#server/define';
import {
  getDocument,
  getDocumentationNavigation,
  searchDocumentation,
} from '../documentation';

export const getDocsNavigation = define.function({
  async get() {
    return getDocumentationNavigation();
  },
});

export const getDocsPage = define.function({
  async get(_context, path: string) {
    return getDocument(path);
  },
});

export const searchDocs = define.function({
  async get(_context, query: string) {
    return searchDocumentation(query);
  },
});
