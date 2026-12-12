import { execFileSync } from 'node:child_process';
import type { Asset, ManifestFile } from '../../types/asset.ts';
import { manifestPath, sameAsset } from './manifest.service.ts';

export type BaseReader = (base: string, kind: string) => Asset[];

export function readBaseAssets(base: string, kind: string): Asset[] {
  try {
    const text = execFileSync('git', ['show', `${base}:${manifestPath(kind)}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return (JSON.parse(text) as ManifestFile).assets ?? [];
  } catch {
    return [];
  }
}

export function changedAssets(
  manifests: ManifestFile[],
  base: string,
  readBase: BaseReader = readBaseAssets,
): Asset[] {
  return manifests.flatMap((manifest) => {
    const before = new Map(
      readBase(base, manifest.kind).map((asset) => [asset.id, asset]),
    );
    return manifest.assets.filter((asset) => {
      const previous = before.get(asset.id);
      return (
        !previous ||
        !sameAsset(previous, asset) ||
        previous.added !== asset.added
      );
    });
  });
}
