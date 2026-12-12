import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  compareIds,
  manifestPath,
  readManifestTexts,
  sameAsset,
  serialiseManifest,
} from './service/manifest/manifest.service.ts';
import { checkPublishedAsset } from './service/remote-check/remote-check.service.ts';
import {
  validateManifestTexts,
  validateWorkflowOptions,
} from './service/validation/validation.service.ts';
import type { Asset, ManifestFile } from './types/asset.ts';

const WORKFLOW = '.github/workflows/add-asset.yaml';

const { values } = parseArgs({
  options: {
    fix: { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    base: { type: 'string', default: 'origin/main' },
  },
});

function baseAssets(base: string, kind: string): Asset[] {
  try {
    const text = execFileSync(
      'git',
      ['show', `${base}:${manifestPath(kind)}`],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    return (JSON.parse(text) as ManifestFile).assets ?? [];
  } catch {
    return [];
  }
}

function changedAssets(manifests: ManifestFile[], base: string): Asset[] {
  return manifests.flatMap((manifest) => {
    const before = new Map(
      baseAssets(base, manifest.kind).map((asset) => [asset.id, asset]),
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

async function fixFormatting(): Promise<void> {
  for (const { kind, text } of await readManifestTexts()) {
    const manifest = JSON.parse(text) as ManifestFile;
    manifest.assets.sort((a, b) => compareIds(a.id, b.id));
    await writeFile(manifestPath(kind), serialiseManifest(manifest));
  }
}

async function main(): Promise<void> {
  if (values.fix) {
    await fixFormatting();
  }

  const { errors, manifests } = validateManifestTexts(
    await readManifestTexts(),
  );
  errors.push(...validateWorkflowOptions(await readFile(WORKFLOW, 'utf8')));

  const count = manifests.reduce(
    (total, manifest) => total + manifest.assets.length,
    0,
  );
  console.log(
    `Checked ${manifests.length} manifest files with ${count} assets.`,
  );

  if (values.remote && errors.length === 0) {
    const assets = values.all
      ? manifests.flatMap((manifest) => manifest.assets)
      : changedAssets(manifests, values.base);
    console.log(
      `Checking ${assets.length} published files${values.all ? '' : ` changed since ${values.base}`}.`,
    );
    for (const asset of assets) {
      const assetErrors = await checkPublishedAsset(asset);
      errors.push(...assetErrors);
      console.log(
        `${assetErrors.length === 0 ? 'ok' : 'FAILED'} ${asset.file}`,
      );
    }
  }

  for (const error of errors) {
    console.error(`::error::${error}`);
  }
  if (errors.length > 0) {
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(`::error::${(error as Error).message}`);
  process.exit(1);
});
