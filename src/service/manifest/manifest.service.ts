import { readdir, readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { KINDS } from '../../config/kinds.ts';
import { LICENCES } from '../../config/licences.ts';
import { MANIFEST_PREFIX, PUBLIC_BASE_URL } from '../../config/library.ts';
import type { Asset, ManifestFile, ManifestIndex } from '../../types/asset.ts';

export const MANIFEST_DIRECTORY = 'manifest';

export type ManifestText = {
  kind: string;
  text: string;
};

export type UpsertResult = {
  manifest: ManifestFile;
  previous?: Asset;
};

export function manifestPath(kind: string, directory = MANIFEST_DIRECTORY): string {
  return posix.join(directory, `${kind}.json`);
}

export function serialiseManifest(manifest: ManifestFile): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export async function readManifestTexts(
  directory = MANIFEST_DIRECTORY,
): Promise<ManifestText[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  return Promise.all(
    names.map(async (name) => ({
      kind: name.slice(0, -'.json'.length),
      text: await readFile(posix.join(directory, name), 'utf8'),
    })),
  );
}

export async function readManifest(kind: string): Promise<ManifestFile> {
  return JSON.parse(await readFile(manifestPath(kind), 'utf8')) as ManifestFile;
}

export async function writeManifest(manifest: ManifestFile): Promise<void> {
  await writeFile(manifestPath(manifest.kind), serialiseManifest(manifest));
}

export function upsertAsset(manifest: ManifestFile, asset: Asset): UpsertResult {
  const previous = manifest.assets.find((existing) => existing.id === asset.id);
  const assets = [...manifest.assets.filter((existing) => existing.id !== asset.id), asset].sort(
    (a, b) => compareIds(a.id, b.id),
  );
  return { manifest: { ...manifest, assets }, previous };
}

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sameAsset(a: Asset, b: Asset): boolean {
  const { added: _addedA, ...restA } = a;
  const { added: _addedB, ...restB } = b;
  return stableStringify(restA) === stableStringify(restB);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => compareIds(a, b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function buildIndex(manifests: ManifestFile[], commit: string): ManifestIndex {
  const kinds: ManifestIndex['kinds'] = {};
  for (const manifest of manifests) {
    const kind = KINDS[manifest.kind as keyof typeof KINDS];
    kinds[manifest.kind] = {
      description: kind?.description ?? '',
      file: `${MANIFEST_PREFIX}${manifest.kind}.json`,
      count: manifest.assets.length,
    };
  }

  const licences: ManifestIndex['licences'] = {};
  for (const [id, licence] of Object.entries(LICENCES)) {
    licences[id] = {
      name: licence.name,
      ...('url' in licence ? { url: licence.url } : {}),
      attribution: licence.attribution,
    };
  }

  return { baseUrl: PUBLIC_BASE_URL, commit, kinds, licences };
}
