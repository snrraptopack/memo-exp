// The built editor extension activated as VS Code would, with only the editor API supplied: a
// project outside this repository as the open folder, and a TypeScript 7 extension that records
// what the extension registers. Prints the content mapper's registration as JSON.
//
//   node editor-host.cjs <extension.cjs> <project folder>
const Module = require('node:module');
const path = require('node:path');

const [entry, project] = process.argv.slice(2);
const registrations = [];
const disposable = () => ({ dispose() {} });
const vscode = {
  Uri: { parse: value => ({ toString: () => value, path: new URL(value).pathname }) },
  RelativePattern: class { constructor(baseUri, pattern) { Object.assign(this, { baseUri, pattern }); } },
  languages: {
    createDiagnosticCollection: () => ({ set() {}, delete() {}, dispose() {} }),
    registerCompletionItemProvider: disposable,
    registerHoverProvider: disposable,
  },
  window: {
    createOutputChannel: () => ({ appendLine: line => process.stderr.write(`[Auwla] ${line}\n`), dispose() {} }),
    showWarningMessage: async message => { process.stderr.write(`[warning] ${message}\n`); },
  },
  commands: { executeCommand: async () => undefined },
  extensions: {
    getExtension: id => id === 'TypeScriptTeam.native-preview' ? {
      activate: async () => ({
        registerContentMappers(extensionId, contributions) {
          registrations.push({ extensionId, contributions });
          return disposable();
        },
      }),
    } : undefined,
  },
  workspace: {
    workspaceFolders: [{ uri: { scheme: 'file', fsPath: project } }],
    textDocuments: [],
    fs: { async readFile() { throw Object.assign(new Error('not used'), { code: 'FileNotFound' }); }, async readDirectory() { return []; } },
    createFileSystemWatcher: () => ({ onDidCreate: disposable, onDidChange: disposable, onDidDelete: disposable, dispose() {} }),
    onDidOpenTextDocument: disposable,
    onDidChangeTextDocument: disposable,
    onDidCloseTextDocument: disposable,
  },
};

const load = Module._load;
Module._load = function (id, ...rest) {
  return id === 'vscode' ? vscode : load.call(this, id, ...rest);
};

const extensionPath = path.resolve(path.dirname(entry), '..');
require(entry).activate({ subscriptions: [], extensionPath, extension: { id: 'amiheretheophilus.auwla-vscode' } }).then(() => {
  process.stdout.write(JSON.stringify(registrations));
});
