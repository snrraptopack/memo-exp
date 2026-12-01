import {
  createMessageConnection,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
} from 'vscode-jsonrpc/node';
import type { CheckingSource } from '../checking/protocol';

interface MapperProject {
  transform(content: string, fileName: string): CheckingSource | Promise<CheckingSource>;
}

export function startMapper(newProject: () => Promise<MapperProject>): void {

  // STDOUT belongs exclusively to the Content-Length framed JSON-RPC transport.
  const connection = createMessageConnection(
    new StreamMessageReader(process.stdin),
    new StreamMessageWriter(process.stdout),
  );
  const projects = new Map<string, Promise<MapperProject>>();
  let initialized = false;

  connection.onRequest('initialize', (params: { positionEncodings?: unknown }) => {
    if (!Array.isArray(params?.positionEncodings) || !params.positionEncodings.includes('utf-16')) {
      throw new ResponseError(-32602, 'The Auwla mapper requires UTF-16 positions');
    }
    initialized = true;
    return { positionEncoding: 'utf-16', diagnosticSource: 'auwla' };
  });

  connection.onRequest('openProject', async (params: { projectHandle: string; options?: Record<string, unknown> }) => {
    if (!initialized) {
      throw new ResponseError(-32002, 'Initialize the mapper before opening a project');
    }
    // Opening or reopening gives the handle a fresh checking project.
    const project = newProject();
    projects.set(params.projectHandle, project);
    await project;
    return {
      optionDiagnostics: Object.keys(params.options ?? {}).map((name) => ({
        path: [name], messageText: `Unknown JSX+ mapper option '${name}'`, code: 1900,
      })),
    };
  });

  connection.onRequest('transform', async (params: { projectHandle: string; fileName: string; content: string }) => {
    const project = projects.get(params.projectHandle);
    if (project === undefined) {
      throw new ResponseError(-32602, 'Unknown or closed mapper project');
    }
    return (await project).transform(params.content, params.fileName);
  });

  connection.onRequest('closeProject', (params: { projectHandle: string }) => {
    projects.delete(params.projectHandle);
    return null;
  });

  connection.onClose(() => {
    projects.clear();
    connection.dispose();
  });
  connection.listen();
}
