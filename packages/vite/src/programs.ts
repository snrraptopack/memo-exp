/**
 * The application's programs as a dev server sees them: the last build, and the edits since
 * (`wiki/compiler/project.md`, "Vite"). Compiling is the application's; this decides when.
 *
 * An edit the page shows is sent as soon as the browser's program has compiled. The server's is
 * compiled a moment later, or at once when something asks for it, so no request is ever answered
 * from the code before the edit: whoever needs the server's program waits here for it.
 */
import type { Application, ApplicationBuild, ApplicationUpdate, ClientUpdate, ProjectBuild } from '@auwla/compiler';

/**
 * How long the server's program waits after an edit was sent, unless it is asked for. The page
 * fetches the changed modules in this time, which compiling in the same process would hold up.
 */
const SERVER_DELAY = 100;

export interface Edit {
  /** Edits count up in the order they were saved. */
  readonly order: number;
  /** The browser's half. */
  readonly client: Promise<ClientUpdate>;
  /** Both halves, with what follows a build done (`ProgramsOptions.afterBuild`). */
  complete(): Promise<ApplicationUpdate>;
}

export interface ProgramsOptions {
  /** The warnings, declarations and styles that follow each build. */
  afterBuild(build: ApplicationBuild): Promise<ApplicationBuild>;
  /** The server's half of an edit sent to the page before it (`Programs.sendFirst`). */
  serverCompiled(update: ApplicationUpdate, timestamp: number): void;
  /** What went wrong compiling that half, other than an error in the author's code. */
  failed(error: unknown): void;
}

export interface Programs {
  /** Whether anything was built yet. A dev server builds on its first request. */
  readonly started: boolean;
  /** Forgets the last build: the next one starts over. */
  restart(): void;
  built(): Promise<ApplicationBuild>;
  /** One program, without waiting for the server's when it is the browser's. */
  program(side: 'client' | 'server'): Promise<ProjectBuild | undefined>;
  /** Whether the last build read this module, in either program. */
  reads(path: string): Promise<boolean>;
  edit(paths: readonly string[]): Edit;
  /** The page gets this edit now, and the server's program is compiled after it. */
  sendFirst(edit: Edit, timestamp: number): void;
  /** Both halves of an edit nothing is sent for before they are compiled. */
  complete(edit: Edit): Promise<ApplicationUpdate>;
  /** Compiles what the server's program is behind on. Undefined when it is behind on nothing. */
  catchUp(): Promise<void> | undefined;
}

export function createPrograms(application: Application, options: ProgramsOptions): Programs {
  let whole: (() => Promise<ApplicationBuild>) | null = null;
  let client: (() => Promise<ProjectBuild>) | null = null;
  /** The server's program as last compiled, which may be behind the browser's. */
  let server: ProjectBuild | undefined;

  /** The edit whose server half waits, and the timer that compiles it. */
  let behind: { readonly edit: Edit; readonly timestamp: number; readonly timer: ReturnType<typeof setTimeout> } | null = null;
  let catching: Promise<void> | null = null;
  let edits = 0;

  /** Counts the restarts: what was compiling at one belongs to the server before it, and is dropped. */
  let restarts = 0;

  async function finished(build: ApplicationBuild, since: number): Promise<ApplicationBuild> {
    if (since !== restarts) return build;
    server = build.server;
    return options.afterBuild(build);
  }

  function begin(): void {
    if (whole !== null) return;
    const since = restarts;
    const first = application.build().then((build) => finished(build, since));
    whole = () => first;
    client = async () => (await first).client;
  }

  function edit(paths: readonly string[]): Edit {
    const since = restarts;
    const half = application.updateClient(paths);
    let both: Promise<ApplicationUpdate> | undefined;
    const made: Edit = {
      order: ++edits,
      client: half,
      complete: () => both ??= half
        .then((update) => update.complete())
        .then(async (update) => ({ ...update, build: await finished(update.build, since) })),
    };
    client = async () => (await half).build;
    whole = async () => {
      // Told to the dev server before anyone goes on with the new program.
      await catchUp();
      return (await made.complete()).build;
    };
    return made;
  }

  function forgetBehind(): void {
    if (behind !== null) clearTimeout(behind.timer);
    behind = null;
  }

  function sendFirst(edit: Edit, timestamp: number): void {
    // An edit still behind is compiled with this one: the application keeps what was not read.
    forgetBehind();
    const timer = setTimeout(() => void catchUp(), SERVER_DELAY);
    behind = { edit, timestamp, timer };
  }

  async function complete(edit: Edit): Promise<ApplicationUpdate> {
    // This compiles what an earlier edit left. A later one, saved between Vite's two hooks for this
    // edit, still has its own half to tell.
    if (behind !== null && behind.edit.order < edit.order) forgetBehind();
    await catching;
    return edit.complete();
  }

  async function finishServer(edit: Edit, timestamp: number, before: Promise<void> | null): Promise<void> {
    const since = restarts;
    await before;
    try {
      const update = await edit.complete();
      if (since === restarts) options.serverCompiled(update, timestamp);
    } catch (error) {
      if (since === restarts) options.failed(error);
    }
  }

  function catchUp(): Promise<void> | undefined {
    if (behind !== null) {
      const { edit, timestamp } = behind;
      forgetBehind();
      const now = finishServer(edit, timestamp, catching);
      catching = now;
      void now.then(() => {
        if (catching === now) catching = null;
      });
    }
    return catching ?? undefined;
  }

  return {
    get started() {
      return whole !== null;
    },
    restart() {
      forgetBehind();
      restarts++;
      whole = null;
      client = null;
      server = undefined;
      catching = null;
    },
    built() {
      begin();
      return whole!();
    },
    async program(side) {
      begin();
      return side === 'client' ? client!() : (await whole!()).server;
    },
    async reads(path) {
      begin();
      if ((await client!()).modules.includes(path) || server?.modules.includes(path) === true) return true;
      if (catchUp() === undefined) return false;
      // The server's program may reach a module it did not before the edit it is behind on.
      return (await whole!()).server?.modules.includes(path) === true;
    },
    edit,
    sendFirst,
    complete,
    catchUp,
  };
}
