// Runs the built artifact in Node, outside the workspace, with only the VS Code API supplied.
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { readFileSync, promises: filesystem } = require('node:fs');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { setTimeout: delay } = require('node:timers/promises');

let completionProvider;
let hoverProvider;
let autoInsert;
let showEditors;
let painted = [];
let problems = [];
const changeListeners = [];
let source = process.argv[3] === undefined
  ? '<style global>\n.card { padding: 4px; unknown-property: red; cur }\n.card:hover { outline: 2px solid blue; }\n.card { color:black @.loading:re; }\n</style>'
  : readFileSync(process.argv[3], 'utf8');
const documentUrl = process.argv[3] === undefined ? new URL('file:///example.auwla') : pathToFileURL(process.argv[3]);
const document = {
  uri: { toString: () => documentUrl.href, path: documentUrl.pathname },
  version: 1,
  languageId: 'auwla',
  getText: () => source,
  offsetAt(position) {
    return source.split('\n').slice(0, position.line)
      .reduce((length, line) => length + line.length + 1, 0) + position.character;
  },
  positionAt(offset) {
    const lines = source.slice(0, offset).split('\n');
    return { line: lines.length - 1, character: lines.at(-1).length };
  },
};
const disposable = () => ({ dispose() {} });
const vscode = {
  Position: class { constructor(line, character) { Object.assign(this, { line, character }); } },
  Uri: { parse: value => ({ toString: () => value, path: new URL(value).pathname }) },
  FileType: { File: 1, Directory: 2 },
  CompletionItemKind: { Folder: 18 },
  Location: class { constructor(uri, range) { Object.assign(this, { uri, range }); } },
  DiagnosticRelatedInformation: class { constructor(location, message) { Object.assign(this, { location, message }); } },
  Range: class {
    constructor(line, character, endLine, endCharacter) {
      this.start = { line, character };
      this.end = { line: endLine, character: endCharacter };
    }
  },
  Diagnostic: class {
    constructor(range, message, severity) { Object.assign(this, { range, message, severity }); }
  },
  DiagnosticSeverity: { Error: 0, Warning: 1 },
  CompletionItem: class {
    constructor(label, kind) { Object.assign(this, { label, kind }); }
  },
  CompletionList: class {
    constructor(items, isIncomplete) { Object.assign(this, { items, isIncomplete }); }
  },
  MarkdownString: class {
    constructor(value = '') { this.value = value; }
    appendCodeblock(value) { this.value += value; return this; }
  },
  SnippetString: class { constructor(value) { this.value = value; } },
  TextEdit: class { constructor(range, newText) { Object.assign(this, { range, newText }); } },
  Hover: class { constructor(contents, range) { Object.assign(this, { contents, range }); } },
  ThemeColor: class { constructor(id) { this.id = id; } },
  languages: {
    createDiagnosticCollection: () => ({
      set: (_uri, entries) => { problems = entries; },
      delete() {}, dispose() {},
    }),
    registerCompletionItemProvider(_selector, provider) { completionProvider = provider; return disposable(); },
    registerHoverProvider(_selector, provider) { hoverProvider = provider; return disposable(); },
  },
  workspace: {
    workspaceFolders: process.argv[4] === '--tags'
      ? [{ uri: { scheme: 'file', fsPath: path.dirname(process.argv[3]) } }]
      : [],
    textDocuments: [document],
    fs: {
      async readFile(uri) {
        try {
          return await filesystem.readFile(fileURLToPath(uri.toString()));
        } catch (error) {
          if (error.code === 'ENOENT') error.code = 'FileNotFound';
          throw error;
        }
      },
      async readDirectory(uri) {
        const entries = await filesystem.readdir(fileURLToPath(uri.toString()), { withFileTypes: true });
        return entries.map(entry => [entry.name, entry.isDirectory() ? 2 : 1]);
      },
    },
    getConfiguration: () => ({ get: (_key, fallback) => fallback }),
    onDidChangeConfiguration: disposable,
    onDidOpenTextDocument: disposable,
    onDidChangeTextDocument(listener) { changeListeners.push(listener); return disposable(); },
    onDidCloseTextDocument: disposable,
  },
  window: {
    createTextEditorDecorationType: () => ({ dispose() {} }),
    visibleTextEditors: [],
    onDidChangeVisibleTextEditors(listener) { showEditors = listener; return disposable(); },
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    showWarningMessage: async () => undefined,
  },
  extensions: {
    getExtension: () => process.argv[4] === '--tags' ? {
      activate: async () => ({
        registerContentMappers: disposable,
        registerLspMiddleware(method, transform) {
          assert.equal(method, 'textDocument/_vs_onAutoInsert');
          autoInsert = transform;
          return disposable();
        },
      }),
    } : undefined,
  },
};

const load = Module._load;
Module._load = function(id, ...args) {
  if (id === 'vscode') {
    return vscode;
  }
  return load.call(this, id, ...args);
};

async function run() {
  const entry = process.argv[2];
  const extensionPath = path.resolve(path.dirname(entry), '..');
  const context = {
    subscriptions: [], extensionPath, extension: { id: 'test.auwla' },
    asAbsolutePath: relative => path.join(extensionPath, relative),
  };
  await require(entry).activate(context);
  if (process.argv[4] === '--tags') {
    assert.equal(typeof autoInsert, 'function');
    const original = source;
    for (const [tag, closer] of [['<>', '</>'], ['<div>', '</div>']]) {
      source = original.replace('<>', tag).replace('</>', '');
      document.version++;
      const cursor = source.indexOf(tag) + tag.length;
      const position = document.positionAt(cursor);
      const params = { _vs_textDocument: { uri: document.uri.toString() }, _vs_position: position, _vs_ch: '>' };
      const result = await autoInsert(null, { params });
      assert.deepEqual(result, {
        _vs_textEditFormat: 2,
        _vs_textEdit: { range: { start: position, end: position }, newText: '$0' + closer },
      });
      source = source.slice(0, cursor) + closer + source.slice(cursor);
      document.version++;
      assert.equal(await autoInsert(null, { params }), null);
    }
    for (const subscription of context.subscriptions) subscription.dispose();
    console.log('Tag and fragment auto-insert passed in Node');
    return;
  }
  if (process.argv[4] === '--sources') {
    const complete = offset => completionProvider.provideCompletionItems(document, document.positionAt(offset));
    const ids = await complete(source.indexOf('"card-look"') + 1);
    assert.ok(ids.items.some(item => item.label === 'card-look'));
    assert.ok(ids.items.some(item => item.label === 'quiet-look'));
    const paths = await complete(source.indexOf('./Theme.auwla') + 2);
    assert.ok(paths.items.some(item => item.label === 'Theme.auwla'));
    source = source.replace('"card-look"', '"absent"');
    document.version++;
    for (const listener of changeListeners) listener({ document });
    await complete(source.indexOf('"absent"') + 1);
    const problem = problems.find(problem => problem.code === 'CSS3001');
    assert.ok(problem.message.includes('No named style "absent"'));
    assert.deepEqual(problem.range.start, document.positionAt(source.indexOf('absent')));
    source = source.replace('"absent"', '"card-look"');
    document.version++;
    for (const listener of changeListeners) listener({ document });
    await complete(source.indexOf('"card-look"') + 1);
    assert.deepEqual(problems, []);
    for (const subscription of context.subscriptions) subscription.dispose();
    console.log('Cross-file CSS: path/ID completion and diagnostic refresh passed in Node');
    return;
  }
  if (process.argv[3] !== undefined) {
    assert.deepEqual(problems, [], 'the real CSS example must have no CSS diagnostics');
    const marker = process.argv[4] ?? (source.includes('@.loading:') ? '@.loading:' : 'border-color: ');
    const offset = source.indexOf(marker) + marker.length;
    assert.ok(offset >= marker.length);
    // Native CSS completion does not offer keywords inside an existing hex
    // token. Reproduce authoring a named value in the unsaved document instead.
    const value = /^(?:#[\da-f]+|[a-z-]+)/i.exec(source.slice(offset));
    assert.ok(value);
    source = source.slice(0, offset) + 're' + source.slice(offset + value[0].length);
    document.version++;
    const lines = source.slice(0, offset + 2).split('\n');
    const position = { line: lines.length - 1, character: lines.at(-1).length };
    const completion = await completionProvider.provideCompletionItems(document, position);
    assert.ok(completion.items.some((item) => item.label === 'red'));
    for (const subscription of context.subscriptions) {
      subscription.dispose();
    }
    console.log('Real example: zero CSS diagnostics and native value completion passed');
    return;
  }
  const position = { line: 1, character: 12 };
  const completion = await completionProvider.provideCompletionItems(document, position);
  const padding = completion.items.find((item) => item.label === 'padding');
  assert.ok(padding, 'the installed artifact must offer padding completion');
  assert.deepEqual(padding.range.start, { line: 1, character: 8 });
  assert.ok((await hoverProvider.provideHover(document, position)).contents.length);
  assert.ok(problems.some((problem) => problem.code === 'unknownProperties'));
  const incomplete = problems.filter((problem) => problem.code === 'css-colonexpected');
  assert.equal(incomplete.length, 1);
  assert.deepEqual(incomplete[0].range.start, { line: 1, character: 45 });
  assert.ok(problems.every((problem) => problem.range.start.line === 1));
  const conditional = await completionProvider.provideCompletionItems(document, { line: 3, character: 32 });
  const red = conditional.items.find((item) => item.label === 'red');
  assert.ok(red, 'the installed artifact must complete native values inside a class condition');
  assert.deepEqual(red.range.start, { line: 3, character: 30 });

  // The installed worker must resolve beside the extension, outside the workspace.
  const leadingComments = '// A comment before the component.\n'.repeat(520);
  const counter = 'export function Counter() {\n  let count = 0;\n  return <button onClick={() => count++}>count</button>;\n}\n';
  source = leadingComments + counter;
  document.version++;
  vscode.window.visibleTextEditors = [{ document, setDecorations(_style, options) { painted = options; } }];
  showEditors(vscode.window.visibleTextEditors);
  assert.equal(painted.length, 0, 'showing an editor must return before analysis finishes');

  // Change the document before the first result arrives. Only the new version may paint.
  source = leadingComments + counter.replace('  return', '  const doubled = count * 2;\n  return')
    .replace('>count</button>', '>doubled</button>');
  document.version++;
  showEditors(vscode.window.visibleTextEditors);

  const deadline = Date.now() + 5_000;
  while (painted.length === 0 && Date.now() < deadline) await delay(20);
  assert.deepEqual(painted.map((decoration) => [decoration.range.end, decoration.renderOptions.after.contentText]), [
    [{ line: 521, character: 11 }, ': state'],
    [{ line: 522, character: 15 }, ': derived ← count'],
  ]);
  for (const subscription of context.subscriptions) {
    subscription.dispose();
  }
  console.log('CSS bundle: completion, hover and diagnostics passed in Node');
  console.log('Reactivity hints passed in Node');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
