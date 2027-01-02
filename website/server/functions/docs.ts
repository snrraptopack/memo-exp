import { define } from '#server/define';
import { getDocument, searchDocumentation } from '#server/documentation';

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
