import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import { select, text } from '../packages/create-auwla/src/prompts';
import { readRegistryPackage, tar } from './release-registry';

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
  homepage?: string;
};

/** Each package's page on npm links here, which is how people, search engines and language models find the docs. */
const HOMEPAGE = 'https://auwla.dev';

/** The one license of the repository, which goes in every package. */
const LICENSE = resolve(import.meta.dir, '..', 'LICENSE');

interface ReleasePackage {
  folder: string;
  directory: string;
  manifest: Manifest;
}

const help = `Usage: bun run release:pack [--all] [--with-deps] [--versions-from <release>] [--dry-run] [--out <directory>] [package[@version] ...]

Run without package arguments in a terminal to choose packages and versions interactively.
Select by package folder or npm name. Defaults come from npm's latest tag.
Packages that have never been published use their package.json version.
--all includes every public framework package. Explicit targets can set versions in that batch.
--with-deps includes local runtime and peer dependencies, plus packages used by selected starters.
--versions-from uses the versions in an earlier release folder. Explicit versions still take precedence.
--dry-run prints the planned versions and writes nothing.
--out sets the parent for the dated release directory (default: .auwla/releases).`;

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

async function choosePackages(
  packages: readonly ReleasePackage[],
  versions: ReadonlyMap<string, string>,
): Promise<Set<ReleasePackage>> {
  const mode = await select('Which packages do you want to pack?', [
    { value: 'selected', label: 'Choose packages' },
    { value: 'all', label: 'All public packages' },
  ]);
  if (mode === 'all') {
    return new Set(packages);
  }

  const chosen = new Set<ReleasePackage>();
  while (chosen.size < packages.length) {
    const options = packages.filter(item => !chosen.has(item)).map(item => ({
      value: item,
      label: item.manifest.name,
      hint: versions.get(item.manifest.name),
    }));
    const question = chosen.size === 0 ? 'Choose a package' : 'Add another package?';
    const next = await select<ReleasePackage | undefined>(question, chosen.size === 0 ? options : [
      { value: undefined, label: `Continue with ${chosen.size} selected` },
      ...options,
    ]);
    if (next === undefined) {
      break;
    }
    chosen.add(next);
  }
  return chosen;
}

function validVersion(version: string): boolean {
  return exactVersion.test(version) && Bun.semver.satisfies(version, version);
}

async function resolveReleaseVersions(
  packages: readonly ReleasePackage[],
  pinnedVersions: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const entries = await Promise.all(packages.map(async ({ manifest: { name, version } }) => {
    const pinned = pinnedVersions.get(name);
    if (pinned !== undefined) {
      return [name, pinned] as const;
    }

    const metadata = await readRegistryPackage(name);
    if (metadata === undefined) {
      return [name, version] as const;
    }

    const latest = metadata['dist-tags']?.latest;
    if (typeof latest !== 'string' || !validVersion(latest)) {
      throw new Error(`npm has no valid latest version for ${name}. Set an explicit version or use --versions-from.`);
    }
    return [name, latest] as const;
  }));
  return new Map(entries);
}

async function chooseVersions(selected: ReadonlySet<ReleasePackage>, versions: Map<string, string>): Promise<void> {
  const edit = await select('Which versions do you want to pack?', [
    { value: false, label: 'Use the default release versions' },
    { value: true, label: 'Set release versions' },
  ]);
  if (!edit) {
    return;
  }

  for (const { manifest } of selected) {
    const fallback = versions.get(manifest.name) ?? manifest.version;
    let version = await text(`Version for ${manifest.name}`, fallback);
    while (!validVersion(version)) {
      console.log('Enter an exact version such as 1.2.3 or 1.2.3-rc.1.');
      version = await text(`Version for ${manifest.name}`, fallback);
    }
    versions.set(manifest.name, version);
  }
}

async function localDependencies(item: ReleasePackage): Promise<Set<string>> {
  const { manifest, directory } = item;
  const names = new Set(dependencyFields.flatMap(field => Object.keys(manifest[field] ?? {})));
  if (item.folder === 'create-auwla') {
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

function run(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.error) {
    throw new Error(`Could not run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} failed in ${cwd}:\n${result.stderr || result.stdout || result.signal}`);
  }
  return result.stdout;
}

async function readReleaseVersions(folder: string, packages: ReadonlyMap<string, ReleasePackage>): Promise<Map<string, string>> {
  const { tarballs } = JSON.parse(await readFile(join(folder, 'release.json'), 'utf8')) as { tarballs: string[] };
  const versions = new Map<string, string>();
  for (const archive of tarballs) {
    if (basename(archive) !== archive || !archive.endsWith('.tgz')) {
      throw new Error(`Invalid tarball name in ${folder}: ${archive}`);
    }

    const manifest = JSON.parse(run(tar, ['-xOf', archive, 'package/package.json'], folder)) as Manifest;
    if (!packages.has(manifest.name)) {
      continue;
    }
    if (!validVersion(manifest.version) || versions.has(manifest.name)) {
      throw new Error(`Invalid or duplicate version for ${manifest.name} in ${folder}`);
    }
    versions.set(manifest.name, manifest.version);
  }
  return versions;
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
  run(tar, ['-xzf', archiveName(item.manifest)], staging);

  const path = join(staging, 'package', 'package.json');
  const packed = await readManifest(path);
  packed.version = versions.get(item.manifest.name) ?? packed.version;
  packed.homepage ??= HOMEPAGE;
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
  await copyFile(LICENSE, join(staging, 'package', 'LICENSE'));

  if (item.folder === 'create-auwla') {
    const starterVersions = Object.fromEntries([...versions].filter(([name]) => name.startsWith('@auwla/')));
    await writeFile(join(staging, 'package', 'dist', 'versions.json'), `${JSON.stringify(starterVersions, null, 2)}\n`);
  }

  const archive = join(scratch, archiveName(packed));
  run(tar, ['-czf', archive, 'package'], staging);
  return archive;
}

async function saveRelease(parent: string, archives: readonly string[]): Promise<string> {
  await mkdir(parent, { recursive: true });
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  const prefix = `pack-${today.getFullYear()}-${month}-${day}-`;
  let number = 0;
  for (const name of await readdir(parent)) {
    const suffix = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (/^\d+$/.test(suffix) && Number.isSafeInteger(Number(suffix))) {
      number = Math.max(number, Number(suffix) + 1);
    }
  }

  // Only show a dated folder after every tarball and the batch list are in place.
  const staging = await mkdtemp(join(parent, '.packing-'));
  try {
    const tarballs = archives.map(archive => basename(archive));
    for (const archive of archives) {
      await copyFile(archive, join(staging, basename(archive)));
    }
    await writeFile(join(staging, 'release.json'), `${JSON.stringify({ tarballs }, null, 2)}\n`);

    while (true) {
      const destination = join(parent, `${prefix}${number}`);
      if (!existsSync(destination)) {
        try {
          await rename(staging, destination);
          return destination;
        } catch (error) {
          // Another pack can finish in this directory while we are copying our archives.
          if (!existsSync(destination)) {
            throw error;
          }
        }
      }
      number += 1;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      all: { type: 'boolean' },
      'with-deps': { type: 'boolean' },
      'versions-from': { type: 'string' },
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
  const interactive = !values.all && positionals.length === 0;
  if (interactive && !(stdin.isTTY && stdout.isTTY)) {
    throw new Error(`Open a terminal to choose packages, or pass package names or --all.\n\n${help}`);
  }

  const root = resolve(import.meta.dir, '..');
  const packages = await releasePackages(root);
  const byName = new Map(packages.map(item => [item.manifest.name, item]));
  const pinnedVersions = values['versions-from'] === undefined
    ? new Map<string, string>()
    : await readReleaseVersions(resolve(values['versions-from']), byName);
  let selected = new Set(values.all ? packages : []);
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
      if (!validVersion(version)) {
        throw new Error(`Expected an exact version in ${target}`);
      }
      pinnedVersions.set(item.manifest.name, version);
    }
  }
  const versions = await resolveReleaseVersions(packages, pinnedVersions);
  if (interactive) {
    selected = await choosePackages(packages, versions);
  }

  let withDependencies = values['with-deps'] === true;
  if (interactive && !withDependencies && selected.size < packages.length) {
    withDependencies = await select('Include local runtime and peer dependencies?', [
      { value: true, label: 'Include dependencies' },
      { value: false, label: 'Only the selected packages' },
    ]);
  }
  if (withDependencies) {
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

  if (interactive) {
    await chooseVersions(selected, versions);
    console.log('\nRelease plan');
  }
  for (const { manifest } of selected) {
    console.log(`${manifest.name}@${versions.get(manifest.name)}`);
  }
  if (values['dry-run']) {
    return;
  }
  if (interactive) {
    const confirmed = await select('Pack these versions?', [
      { value: true, label: 'Build tarballs' },
      { value: false, label: 'Cancel' },
    ]);
    if (!confirmed) {
      return;
    }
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
      const { name } = item.manifest;
      console.log(`Packing ${archives.length + 1}/${selected.size} ${name}@${versions.get(name)}`);
      archives.push(await pack(item, versions, scratch));
    }
    const parent = resolve(values.out ?? join(root, '.auwla', 'releases'));
    console.log('Saving tarballs...');
    const destination = await saveRelease(parent, archives);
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
