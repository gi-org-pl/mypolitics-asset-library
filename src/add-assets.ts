import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, posix } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PUBLIC_BASE_URL } from './config/library.ts';
import { appendSummary, setOutput } from './infra/github/actions.client.ts';
import {
  buildAsset,
  today,
  type AssetRequest,
} from './service/asset-builder/asset-builder.service.ts';
import {
  readManifestTexts,
  sameAsset,
  serialiseManifest,
  upsertAsset,
} from './service/manifest/manifest.service.ts';
import { validateManifestTexts } from './service/validation/validation.service.ts';
import type { ManifestFile } from './types/asset.ts';

type BatchItem = {
  id?: unknown;
  kind?: unknown;
  file_url?: unknown;
  source?: unknown;
  author?: unknown;
  licence?: unknown;
  name?: unknown;
  shape?: unknown;
  remove_background?: unknown;
  background?: unknown;
  white_background?: unknown;
  crop?: unknown;
  padding?: unknown;
  recolour?: unknown;
  knockout?: unknown;
  refs?: unknown;
};

type BatchList = {
  assets?: BatchItem[];
};

type ItemResult = {
  id: string;
  kind: string;
  status: 'added' | 'updated' | 'unchanged' | 'failed';
  detail: string;
};

const OUTPUT_DIRECTORY = 'out';

const DOWNLOAD_PAUSE_MS = 250;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toRequest(item: BatchItem): AssetRequest {
  const refs: Record<string, string> = {};
  if (item.refs && typeof item.refs === 'object') {
    for (const [key, value] of Object.entries(item.refs)) {
      refs[key] = String(value);
    }
  }
  return {
    id: text(item.id),
    kind: text(item.kind),
    fileUrl: text(item.file_url),
    source: text(item.source),
    author: text(item.author),
    licence: text(item.licence),
    name: text(item.name),
    shape: text(item.shape),
    removeBackground:
      typeof item.remove_background === 'boolean'
        ? String(item.remove_background)
        : text(item.remove_background),
    background: text(item.background),
    whiteBackground: item.white_background === true ? 'true' : '',
    crop: Array.isArray(item.crop) ? item.crop.join(',') : text(item.crop),
    padding:
      typeof item.padding === 'number'
        ? String(item.padding)
        : text(item.padding),
    recolour: Array.isArray(item.recolour)
      ? item.recolour.join(',')
      : text(item.recolour),
    knockout: item.knockout === true ? 'true' : '',
    refs,
  };
}

function fail(errors: string[]): never {
  for (const error of errors) {
    console.error(`::error::${error}`);
  }
  process.exit(1);
}

async function main(): Promise<void> {
  const listPath = process.argv[2];
  const batch = (process.env.BATCH_NAME ?? '').trim();
  if (!listPath || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(batch)) {
    fail([
      'Usage: BATCH_NAME=<lowercase-name> node src/add-assets.ts <list.json>',
    ]);
  }

  const list = JSON.parse(await readFile(listPath, 'utf8')) as BatchList;
  if (!Array.isArray(list.assets) || list.assets.length === 0) {
    fail(['The list needs a non-empty "assets" array.']);
  }

  const manifests = new Map<string, ManifestFile>(
    (await readManifestTexts()).map(({ kind, text: content }) => [
      kind,
      JSON.parse(content) as ManifestFile,
    ]),
  );
  const changed = new Map<string, ItemResult[]>();
  const results: ItemResult[] = [];
  const uploads: string[] = [];
  const seen = new Set<string>();
  const added = today();

  await mkdir(posix.join(OUTPUT_DIRECTORY, 'files'), { recursive: true });
  await mkdir(posix.join(OUTPUT_DIRECTORY, 'manifest'), { recursive: true });

  for (const [index, item] of list.assets.entries()) {
    const request = toRequest(item);
    const label = request.id || `item ${index + 1}`;
    if (seen.has(request.id)) {
      results.push({
        id: label,
        kind: request.kind,
        status: 'failed',
        detail: 'listed twice',
      });
      continue;
    }
    seen.add(request.id);

    try {
      if (index > 0) {
        await sleep(DOWNLOAD_PAUSE_MS);
      }
      const { asset, kind, data } = await buildAsset(request, added);
      const current = manifests.get(kind) ?? { kind, assets: [] };
      const { manifest, previous } = upsertAsset(current, asset);
      if (previous && sameAsset(previous, asset)) {
        results.push({
          id: asset.id,
          kind,
          status: 'unchanged',
          detail: asset.file,
        });
        continue;
      }

      manifests.set(kind, manifest);
      const path = posix.join(OUTPUT_DIRECTORY, 'files', basename(asset.file));
      await writeFile(path, data);
      uploads.push(`${asset.file}\t${path}\t${asset.mime}`);

      const result: ItemResult = {
        id: asset.id,
        kind,
        status: previous ? 'updated' : 'added',
        detail: asset.file,
      };
      results.push(result);
      changed.set(kind, [...(changed.get(kind) ?? []), result]);
      console.log(`${result.status} ${asset.file}`);
    } catch (error) {
      const detail = (error as Error).message;
      results.push({
        id: label,
        kind: request.kind,
        status: 'failed',
        detail,
      });
      console.log(`failed ${label}: ${detail}`);
    }
  }

  const { errors } = validateManifestTexts(
    [...manifests.values()].map((manifest) => ({
      kind: manifest.kind,
      text: serialiseManifest(manifest),
    })),
  );
  if (errors.length > 0) {
    fail(errors);
  }

  for (const [kind, kindResults] of changed) {
    const manifest = manifests.get(kind);
    if (!manifest) {
      continue;
    }
    await writeFile(
      posix.join(OUTPUT_DIRECTORY, 'manifest', `${kind}.json`),
      serialiseManifest(manifest),
    );
    const title = `feat: Add ${kindResults.length} ${kind} asset${kindResults.length === 1 ? '' : 's'} to the asset library`;
    const body = [
      `From the batch ${batch}:`,
      '',
      ...kindResults.map((result) => `- ${result.id} (${result.status})`),
    ].join('\n');
    await writeFile(
      posix.join(OUTPUT_DIRECTORY, `commit-${kind}.txt`),
      `${title}\n\n${body}\n`,
    );
    await writeFile(posix.join(OUTPUT_DIRECTORY, `title-${kind}.txt`), title);
  }
  await writeFile(
    posix.join(OUTPUT_DIRECTORY, 'uploads.tsv'),
    uploads.map((line) => `${line}\n`).join(''),
  );

  const failed = results.filter((result) => result.status === 'failed');
  await setOutput('kinds', [...changed.keys()].sort().join(' '));
  await setOutput('failed', String(failed.length));

  const count = (status: ItemResult['status']) =>
    results.filter((result) => result.status === status).length;
  await appendSummary(
    [
      `### Batch ${batch}`,
      '',
      `${count('added')} added, ${count('updated')} updated, ${count('unchanged')} unchanged, ${failed.length} failed.`,
      '',
      '| Id | Kind | Result | File or reason |',
      '| --- | --- | --- | --- |',
      ...results.map((result) => {
        const detail =
          result.status === 'failed'
            ? result.detail.replace(/\|/g, '\\|')
            : `[${result.detail}](${PUBLIC_BASE_URL}${result.detail})`;
        return `| ${result.id} | ${result.kind} | ${result.status} | ${detail} |`;
      }),
    ].join('\n'),
  );
}

main().catch((error: unknown) => fail([(error as Error).message]));
