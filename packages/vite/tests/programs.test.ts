/**
 * When the dev server compiles the server's half of an edit the page already has
 * (`src/programs.ts`): over an application whose compiles the test counts and holds.
 */
import type { Application, ApplicationBuild, ApplicationUpdate, ProjectBuild } from '@auwla/compiler';
import { describe, expect, it } from 'bun:test';
import { createPrograms } from '../src/programs';

function program(name: string, modules: readonly string[]): ProjectBuild {
  return { ok: true, output: { './name': name }, modules, stylesheets: [], authoredLengths: {} } as unknown as ProjectBuild;
}

function whole(client: ProjectBuild, server: ProjectBuild): ApplicationBuild {
  return { client, server, functions: [], declarations: null, functionDeclarations: {}, serverConfigDeclarations: null };
}

function setup() {
  const log: string[] = [];
  const told: ApplicationUpdate[] = [];
  let clients = 0;
  let servers = 0;
  let behind: string[] = [];
  let failure: Error | undefined;
  let client = program('client 0', ['./App']);
  let server = program('server 0', ['./App', './server']);

  const application: Application = {
    build: async () => whole(client, server),
    update: () => { throw new Error('not used'); },
    async updateClient(paths) {
      client = program(`client ${++clients}`, ['./App']);
      log.push(`client ${paths.join()}`);
      behind.push(...paths);
      const own = client;
      return {
        build: own, changed: [...paths], removed: [],
        async complete() {
          if (failure !== undefined) throw failure;
          const changed = behind;
          behind = [];
          if (changed.length > 0) {
            server = program(`server ${++servers}`, ['./App', './server', './added']);
            log.push(`server ${changed.join()}`);
          }
          return { build: whole(client, server), client: { changed: [...paths], removed: [] }, server: { changed, removed: [] } };
        },
      };
    },
  };
  const programs = createPrograms(application, {
    afterBuild: async (build) => build,
    serverCompiled: (update) => { told.push(update); log.push('told'); },
    failed: (error) => log.push(String(error)),
  });
  return { programs, log, told, fail: (error: Error | undefined) => { failure = error; } };
}

const nameOf = (build: ProjectBuild | undefined): string | undefined => build?.ok === true ? build.output['./name'] : undefined;

describe('the programs of a dev server', () => {
  it('gives the browser its program without the server\'s, which follows on its own', async () => {
    const { programs, log } = setup();
    await programs.built();
    const edit = programs.edit(['./App']);
    await edit.client;
    programs.sendFirst(edit, 1);
    expect(nameOf(await programs.program('client'))).toBe('client 1');
    expect(log).toEqual(['client ./App']);
    await Bun.sleep(200);
    expect(log).toEqual(['client ./App', 'server ./App', 'told']);
    expect(programs.catchUp()).toBeUndefined();
  });

  it('tells the server\'s changes before whoever asked for its program goes on, and once', async () => {
    const { programs, log, told } = setup();
    await programs.built();
    const edit = programs.edit(['./App']);
    await edit.client;
    programs.sendFirst(edit, 1);
    const [server, build] = await Promise.all([programs.program('server'), programs.built()]);
    log.push('asked');
    expect(nameOf(server)).toBe('server 1');
    expect(nameOf(build.server)).toBe('server 1');
    expect(log).toEqual(['client ./App', 'server ./App', 'told', 'asked']);
    await Bun.sleep(200);
    expect(told).toHaveLength(1);
  });

  it('compiles two quick edits once for the server', async () => {
    const { programs, log, told } = setup();
    await programs.built();
    for (const path of ['./App', './Title']) {
      const edit = programs.edit([path]);
      await edit.client;
      programs.sendFirst(edit, 1);
    }
    await programs.catchUp();
    expect(log).toEqual(['client ./App', 'client ./Title', 'server ./App,./Title', 'told']);
    expect(told[0]!.server!.changed).toEqual(['./App', './Title']);
  });

  it('gives an edit that waits for both halves the changes of one that did not', async () => {
    const { programs, told } = setup();
    await programs.built();
    const first = programs.edit(['./App']);
    await first.client;
    programs.sendFirst(first, 1);
    const second = programs.edit(['./server']);
    await second.client;
    expect((await programs.complete(second)).server!.changed).toEqual(['./App', './server']);
    await Bun.sleep(200);
    expect(told).toEqual([]);
  });

  it('keeps a later edit\'s server half when the edit before it is asked for again', async () => {
    // Vite asks for an edit once for the browser and once for the server. A save between the two was
    // dropped with the second, and the server went on with the code from before it (2026-12-26).
    const { programs, log, told } = setup();
    await programs.built();
    const first = programs.edit(['./server']);
    await first.client;
    await programs.complete(first);
    const second = programs.edit(['./App']);
    await second.client;
    programs.sendFirst(second, 2);
    await programs.complete(first);
    expect(nameOf(await programs.program('server'))).toBe('server 2');
    expect(told.map((update) => update.server!.changed)).toEqual([['./App']]);
    expect(log).toEqual(['client ./server', 'server ./server', 'client ./App', 'server ./App', 'told']);
  });

  it('knows a module only the server\'s program reads, also one from an edit it is behind on', async () => {
    const { programs } = setup();
    await programs.built();
    expect(await programs.reads('./server')).toBe(true);
    expect(await programs.reads('./added')).toBe(false);
    const edit = programs.edit(['./App']);
    await edit.client;
    programs.sendFirst(edit, 1);
    expect(await programs.reads('./added')).toBe(true);
  });

  it('tells nothing of an edit from before a restart, even one being compiled', async () => {
    const { programs, log, told } = setup();
    await programs.built();
    const edit = programs.edit(['./App']);
    await edit.client;
    programs.sendFirst(edit, 1);
    const compiling = programs.catchUp();
    programs.restart();
    await compiling;
    expect(log).toEqual(['client ./App', 'server ./App']);
    expect(told).toEqual([]);
    expect(programs.catchUp()).toBeUndefined();
    expect(programs.started).toBe(false);
  });

  it('reports a compiler that threw, and goes on with the next edit', async () => {
    const { programs, log, fail } = setup();
    await programs.built();
    fail(new Error('compiler bug'));
    const edit = programs.edit(['./App']);
    await edit.client;
    programs.sendFirst(edit, 1);
    await programs.catchUp();
    expect(log).toEqual(['client ./App', 'Error: compiler bug']);
    fail(undefined);
    const next = programs.edit(['./App']);
    await next.client;
    programs.sendFirst(next, 2);
    await programs.catchUp();
    expect(log.slice(2)).toEqual(['client ./App', 'server ./App,./App', 'told']);
  });
});
