import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import { select } from '../packages/create-auwla/src/prompts';

const registry = 'https://registry.npmjs.org/';
const releaseRoot = resolve(import.meta.dir, '../.auwla/releases');
const starterNames = new Set(['auwla-create', 'create-auwla']);

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

interface Package {
  name: string;
  version: string;
  path: string;
  dependencies: Map<string, string>;
}

type PublishedVersions = Record<string, { dist?: { integrity?: string } }>;

function capture(command: string, args: string[]): string {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    throw new Error(result.error?.message ?? (result.stderr?.trim() || `${command} failed`));
  }
  return result.stdout;
}

function npmCommand(): [string, ...string[]] {
  const npm = Bun.which('npm');
  if (!npm) {
    throw new Error('Install Node.js with npm before publishing.');
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(npm)) {
    // Run npm's JavaScript entry in Node so Windows paths never go through cmd expansion.
    const cli = join(dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const node = Bun.which('node');
    if (!node || !existsSync(cli)) {
      throw new Error('Could not find npm-cli.js next to npm.cmd. Add the Node.js installation directory to PATH.');
    }
    return [node, cli];
  }
  return [npm];
}

async function chooseRelease(): Promise<string> {
  if (!(stdin.isTTY && stdout.isTTY)) {
    throw new Error('Pass the release folder when running without a terminal.');
  }
  const options = [];
  if (existsSync(releaseRoot)) {
    for (const entry of await readdir(releaseRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('pack-')) {
        const value = join(releaseRoot, entry.name);
        const count = (await readdir(value)).filter(name => name.endsWith('.tgz')).length;
        if (count > 0) {
          const { mtime } = await stat(value);
          options.push({ value, label: entry.name, hint: `${count} tarballs, ${mtime.toLocaleString()}`, mtime });
        }
      }
    }
  }
  if (!options.length) {
    throw new Error('No release folders found. Run bun run release:pack first.');
  }
  options.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  return select('Choose a release', options);
}

async function releaseTarballs(folder: string): Promise<string[]> {
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.tgz'))
    .map(entry => entry.name);
  const receipt = join(folder, 'release.json');
  if (existsSync(receipt)) {
    const { tarballs } = JSON.parse(await readFile(receipt, 'utf8')) as { tarballs?: unknown };
    const actual = new Set(files);
    if (!Array.isArray(tarballs) || tarballs.length !== files.length ||
        !tarballs.every(file => typeof file === 'string' && actual.delete(file))) {
      throw new Error(`The tarballs in ${folder} differ from release.json. Choose the original batch or pack a new one.`);
    }
  }
  return files;
}

function readPackage(path: string): Package {
  const read = <T>(entry: string): T => JSON.parse(capture('tar', ['-xOf', path, entry])) as T;
  const manifest = read<Manifest>('package/package.json');
  if (manifest.private || (!/^@auwla\/[a-z0-9-]+$/.test(manifest.name) && !starterNames.has(manifest.name))) {
    throw new Error(`Expected a public Auwla package in ${path}.`);
  }
  const dependencies = new Map(Object.entries(manifest.dependencies ?? {}));
  for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if (!manifest.peerDependenciesMeta?.[name]?.optional) {
      dependencies.set(name, range);
    }
  }
  if (starterNames.has(manifest.name)) {
    const pins = read<Record<string, string>>('package/dist/versions.json');
    for (const entry of capture('tar', ['-tf', path]).split(/\r?\n/)) {
      if (entry.startsWith('package/templates/') && entry.endsWith('/package.json')) {
        const template = read<Manifest>(entry);
        for (const name of Object.keys({ ...template.dependencies, ...template.devDependencies })) {
          if (name.startsWith('@auwla/')) {
            if (!pins[name]) {
              throw new Error(`The starter has no version for ${name}. Repack the release.`);
            }
            dependencies.set(name, `^${pins[name]}`);
          }
        }
      }
    }
  }
  return { name: manifest.name, version: manifest.version, path, dependencies };
}

async function registryVersions(name: string): Promise<PublishedVersions> {
  const response = await fetch(new URL(encodeURIComponent(name), registry), {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) {
    return {};
  }
  if (!response.ok) {
    throw new Error(`Could not check ${name} on npm (HTTP ${response.status}).`);
  }
  const result = await response.json() as { versions: PublishedVersions };
  return result.versions;
}

function publishOrder(packages: ReadonlyMap<string, Package>): Package[] {
  const visited = new Set<string>();
  const ordered: Package[] = [];
  function visit(item: Package) {
    if (visited.has(item.name)) {
      return;
    }
    // The compiler and JSX+ depend on each other. Visit the pair once and publish both.
    visited.add(item.name);
    for (const name of item.dependencies.keys()) {
      const dependency = packages.get(name);
      if (dependency) {
        visit(dependency);
      }
    }
    ordered.push(item);
  }
  for (const item of packages.values()) {
    if (!starterNames.has(item.name)) {
      visit(item);
    }
  }
  for (const name of starterNames) {
    const starter = packages.get(name);
    if (starter) {
      visit(starter);
    }
  }
  return ordered;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { 'dry-run': { type: 'boolean' }, tag: { type: 'string', default: 'latest' }, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help || positionals.length > 1) {
    console.log('Usage: bun run release:publish [release-folder] [--dry-run] [--tag <tag>]');
    process.exitCode = positionals.length > 1 ? 1 : 0;
    return;
  }
  const dryRun = values['dry-run'] === true;
  if (!dryRun && !(stdin.isTTY && stdout.isTTY)) {
    throw new Error('Run the publish command in a terminal to confirm the release.');
  }

  const folder = positionals[0] ? resolve(positionals[0]) : await chooseRelease();
  const packages = new Map<string, Package>();
  const names = new Set<string>();
  for (const file of await releaseTarballs(folder)) {
    const item = readPackage(join(folder, file));
    if (packages.has(item.name)) {
      throw new Error(`The batch contains more than one tarball for ${item.name}.`);
    }
    packages.set(item.name, item);
    names.add(item.name);
    for (const name of item.dependencies.keys()) {
      if (name.startsWith('@auwla/')) {
        names.add(name);
      }
    }
  }
  if (!packages.size) {
    throw new Error(`No tarballs in ${folder}. Run bun run release:pack first.`);
  }

  const published = new Map(await Promise.all([...names].map(async name => [name, await registryVersions(name)] as const)));
  const pending: Package[] = [];
  console.log(`\n${dryRun ? 'Dry run' : 'Publish plan'}\n${folder}\n${registry} (public, tag ${values.tag})\n`);
  for (const item of publishOrder(packages)) {
    for (const [name, range] of item.dependencies) {
      if (name.startsWith('@auwla/')) {
        const available = [...Object.keys(published.get(name) ?? {}), packages.get(name)?.version ?? ''];
        if (!available.some(version => Bun.semver.satisfies(version, range))) {
          throw new Error(`${item.name} requires ${name}@${range}. Include a compatible tarball in this release or publish that dependency first.`);
        }
      }
    }
    const release = published.get(item.name)?.[item.version];
    if (release === undefined) {
      pending.push(item);
      console.log(`${dryRun ? 'Would publish' : 'Publish'} ${item.name}@${item.version}`);
    } else {
      const hash = createHash('sha512').update(await Bun.file(item.path).bytes()).digest('base64');
      if (release.dist?.integrity !== `sha512-${hash}`) {
        throw new Error(`${item.name}@${item.version} already exists on npm with different contents. Use a new version.`);
      }
      console.log(`Skip    ${item.name}@${item.version} (already published)`);
    }
  }
  if (!pending.length) {
    return;
  }

  const [npm, ...prefix] = npmCommand();
  const scopeRegistry = capture(npm, [...prefix, 'config', 'get', '@auwla:registry']).trim();
  if (scopeRegistry && scopeRegistry !== 'undefined' && scopeRegistry.replace(/\/$/, '') !== registry.slice(0, -1)) {
    throw new Error('npm is configured to use a different registry for @auwla. Set that scope to the public npm registry before publishing.');
  }
  if (!dryRun) {
    const account = capture(npm, [...prefix, 'whoami', '--registry', registry]).trim();
    const confirmed = await select(`Publish ${pending.length} packages as ${account}?`, [
      { value: false, label: 'Cancel' },
      { value: true, label: 'Publish to npm' },
    ]);
    if (!confirmed) {
      return;
    }
  }

  for (const item of pending) {
    const args = [...prefix, 'publish', item.path, '--access', 'public', '--registry', registry,
      '--tag', values.tag, '--ignore-scripts', '--loglevel', 'warn'];
    if (dryRun) {
      args.push('--dry-run');
    }
    const result = spawnSync(npm, args, { stdio: 'inherit' });
    if (result.status !== 0) {
      const action = dryRun ? 'failed npm’s publish dry run' : 'did not publish';
      throw new Error(`${item.name}@${item.version} ${action}. Run the same command again after resolving the npm error.`);
    }
  }
  console.log(dryRun ? '\nDry run complete.' : '\nRelease published.');
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
