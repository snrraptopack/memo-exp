import { define } from '#server/define';
import { getDocument, getDocumentationNavigation } from '#server/documentation';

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
