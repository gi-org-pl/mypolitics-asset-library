import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { changedAssets } from './service/manifest/changes.service.ts';
import {
  compareIds,
  manifestPath,
  readManifestTexts,
  serialiseManifest,
} from './service/manifest/manifest.service.ts';
import { checkPublishedAsset } from './service/remote-check/remote-check.service.ts';
import {
  validateManifestTexts,
  validateWorkflowOptions,
} from './service/validation/validation.service.ts';
import type { ManifestFile } from './types/asset.ts';

const WORKFLOW = '.github/workflows/add-asset.yaml';

const { values } = parseArgs({
  options: {
    fix: { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    base: { type: 'string', default: 'origin/main' },
  },
});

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
