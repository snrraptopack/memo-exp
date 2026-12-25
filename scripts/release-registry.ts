export const registry = 'https://registry.npmjs.org/';

export type PublishedVersions = Record<string, { dist?: { integrity?: string } }>;

interface RegistryPackage {
  'dist-tags'?: { latest?: string };
  versions: PublishedVersions;
}

export async function readRegistryPackage(name: string): Promise<RegistryPackage | undefined> {
  const response = await fetch(new URL(encodeURIComponent(name), registry), {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`Could not check ${name} on npm (HTTP ${response.status}).`);
  }
  return await response.json() as RegistryPackage;
}
