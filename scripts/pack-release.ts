import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const dependencyFields = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
const manifestFields = [...dependencyFields, 'devDependencies'] as const;
const workspaceRanges = new Map([['workspace:*', ''], ['workspace:^', '^'], ['workspace:~', '~']]);
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;

type DependencyField = (typeof manifestFields)[number];
type Manifest = Partial<Record<DependencyField, Record<string, string>>> & {
  name: string;
  version: string;
  private?: boolean;
  publishConfig?: { access?: string };
};

interface ReleasePackage {
  folder: string;
  directory: string;
  manifest: Manifest;
}

const help = `Usage: bun run release:pack [--all] [--with-deps] [--dry-run] [--out <directory>] [package[@version] ...]

Select by package folder or npm name. An omitted version uses package.json.
--all includes every public framework package. Explicit targets can set versions in that batch.
--with-deps includes local runtime and peer dependencies, plus packages used by selected starters.
--dry-run prints the planned versions and writes nothing.
--out sets the parent for a new release directory (default: .auwla/releases).`;

async function readManifest(path: string): Promise<Manifest> {
  return JSON.parse(await readFile(path, 'utf8')) as Manifest;
}

async function releasePackages(root: string): Promise<ReleasePackage[]> {
  const packages = join(root, 'packages');
  const result: ReleasePackage[] = [];
  for (const entry of await readdir(packages, { withFileTypes: true })) {
    const directory = join(packages, entry.name);
    const path = join(directory, 'package.json');
    if (entry.isDirectory() && existsSync(path)) {
      const manifest = await readManifest(path);
      if (!manifest.private && manifest.publishConfig?.access === 'public') {
        result.push({ folder: entry.name, directory, manifest });
      }
    }
  }
  return result;
}

async function localDependencies(item: ReleasePackage): Promise<Set<string>> {
  const { manifest, directory } = item;
  const names = new Set(dependencyFields.flatMap(field => Object.keys(manifest[field] ?? {})));
  if (manifest.name === 'create-auwla') {
    const templates = join(directory, 'templates');
    for await (const file of new Bun.Glob('**/package.json').scan(templates)) {
      const template = await readManifest(join(templates, file));
      for (const field of manifestFields) {
        for (const name of Object.keys(template[field] ?? {})) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.error) {
    throw new Error(`Could not run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} failed in ${cwd}:\n${result.stderr || result.stdout || result.signal}`);
  }
}

function archiveName({ name, version }: Manifest): string {
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

/** Start with Bun's exact publishable file list and its resolved dependency ranges. */
async function pack(
  item: ReleasePackage,
  versions: ReadonlyMap<string, string>,
  scratch: string,
): Promise<string> {
  const staging = join(scratch, item.folder);
  await mkdir(staging);
  run(process.execPath, ['pm', 'pack', '--destination', staging, '--quiet'], item.directory);
  run('tar', ['-xzf', archiveName(item.manifest)], staging);

  const path = join(staging, 'package', 'package.json');
  const packed = await readManifest(path);
  packed.version = versions.get(item.manifest.name) ?? packed.version;
  for (const field of manifestFields) {
    const dependencies = packed[field] ?? {};
    for (const [name, specifier] of Object.entries(item.manifest[field] ?? {})) {
      const prefix = workspaceRanges.get(specifier);
      const version = versions.get(name);
      if (prefix !== undefined && version !== undefined) {
        dependencies[name] = prefix + version;
      }
    }
    for (const [name, specifier] of Object.entries(dependencies)) {
      if (/^(workspace|catalog|file|link):/.test(specifier)) {
        throw new Error(`${packed.name} has a local-only ${field} entry for ${name}: ${specifier}`);
      }
    }
  }
  await writeFile(path, `${JSON.stringify(packed, null, 2)}\n`);

  if (packed.name === 'create-auwla') {
    const starterVersions = Object.fromEntries([...versions].filter(([name]) => name.startsWith('@auwla/')));
    await writeFile(join(staging, 'package', 'dist', 'versions.json'), `${JSON.stringify(starterVersions, null, 2)}\n`);
  }

  const archive = join(scratch, archiveName(packed));
  run('tar', ['-czf', archive, 'package'], staging);
  return archive;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      all: { type: 'boolean' },
      'with-deps': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (!values.all && positionals.length === 0) {
    throw new Error(`Select at least one package or pass --all.\n\n${help}`);
  }

  const root = resolve(import.meta.dir, '..');
  const packages = await releasePackages(root);
  const byName = new Map(packages.map(item => [item.manifest.name, item]));
  const versions = new Map(packages.map(({ manifest }) => [manifest.name, manifest.version]));
  const selected = new Set(values.all ? packages : []);
  const explicit = new Set<string>();
  for (const target of positionals) {
    const at = target.lastIndexOf('@');
    const name = at > 0 ? target.slice(0, at) : target;
    const item = byName.get(name) ?? packages.find(candidate => candidate.folder === name);
    if (item === undefined) {
      throw new Error(`Unknown public package: ${name}`);
    }
    if (explicit.has(item.manifest.name)) {
      throw new Error(`Package selected twice: ${item.manifest.name}`);
    }
    explicit.add(item.manifest.name);
    selected.add(item);
    if (at > 0) {
      const version = target.slice(at + 1);
      if (!exactVersion.test(version) || !Bun.semver.satisfies(version, version)) {
        throw new Error(`Expected an exact version in ${target}`);
      }
      versions.set(item.manifest.name, version);
    }
  }
  if (values['with-deps']) {
    // A Set visits newly added items and terminates when two packages depend on each other.
    for (const item of selected) {
      for (const name of await localDependencies(item)) {
        const dependency = byName.get(name);
        if (dependency !== undefined) {
          selected.add(dependency);
        }
      }
    }
  }

  for (const { manifest } of selected) {
    console.log(`${manifest.name}@${versions.get(manifest.name)}`);
  }
  if (values['dry-run']) {
    return;
  }
  for (const { directory, folder } of selected) {
    if (!existsSync(join(directory, 'dist'))) {
      throw new Error(`packages/${folder}/dist is missing. Run bun run build at the repository root.`);
    }
  }

  const scratch = await mkdtemp(join(tmpdir(), 'auwla-release-'));
  try {
    const archives: string[] = [];
    for (const item of selected) {
      archives.push(await pack(item, versions, scratch));
    }
    const parent = resolve(values.out ?? join(root, '.auwla', 'releases'));
    await mkdir(parent, { recursive: true });
    const destination = await mkdtemp(join(parent, 'pack-'));
    for (const archive of archives) {
      await copyFile(archive, join(destination, basename(archive)));
    }
    console.log(`Tarballs: ${destination}`);
  } finally {
    // scratch is the absolute directory allocated by mkdtemp above.
    await rm(scratch, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
