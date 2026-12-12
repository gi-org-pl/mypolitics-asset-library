import { mkdir, writeFile } from 'node:fs/promises';
import { basename, posix } from 'node:path';
import { PUBLIC_BASE_URL } from './config/library.ts';
import { appendSummary, setOutput } from './infra/github/actions.client.ts';
import {
  buildAsset,
  parseRefs,
  today,
  type AssetRequest,
} from './service/asset-builder/asset-builder.service.ts';
import {
  readManifest,
  readManifestTexts,
  sameAsset,
  upsertAsset,
  writeManifest,
} from './service/manifest/manifest.service.ts';
import { validateManifestTexts } from './service/validation/validation.service.ts';

const OUTPUT_DIRECTORY = 'out';

function readRequest(): AssetRequest {
  const value = (name: string) => (process.env[`INPUT_${name}`] ?? '').trim();
  return {
    id: value('ID'),
    kind: value('KIND'),
    fileUrl: value('FILE_URL'),
    source: value('SOURCE'),
    author: value('AUTHOR'),
    licence: value('LICENCE'),
    name: value('NAME'),
    shape: value('SHAPE'),
    removeBackground: value('REMOVE_BACKGROUND'),
    background: value('BACKGROUND'),
    whiteBackground: value('WHITE_BACKGROUND'),
    crop: value('CROP'),
    padding: value('PADDING'),
    recolour: value('RECOLOUR'),
    knockout: value('KNOCKOUT'),
    refs: parseRefs(value('REFS')),
  };
}

function fail(errors: string[]): never {
  for (const error of errors) {
    console.error(`::error::${error}`);
  }
  process.exit(1);
}

async function main(): Promise<void> {
  const { asset, kind, data } = await buildAsset(readRequest(), today());

  const { manifest, previous } = upsertAsset(await readManifest(kind), asset);
  if (previous && sameAsset(previous, asset)) {
    fail([
      `${asset.id} is already in the library with the same file and the same data.`,
    ]);
  }

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  const path = posix.join(OUTPUT_DIRECTORY, basename(asset.file));
  await writeFile(path, data);
  await writeManifest(manifest);

  const { errors } = validateManifestTexts(await readManifestTexts());
  if (errors.length > 0) {
    fail(errors);
  }

  const url = `${PUBLIC_BASE_URL}${asset.file}`;
  const replaced =
    previous && previous.file !== asset.file ? previous.file : undefined;
  const title = previous
    ? `feat: Update ${asset.id} in the asset library`
    : `feat: Add ${asset.id} to the asset library`;
  const lines = [
    `Adds \`${asset.file}\` (${asset.mime}, ${asset.width}x${asset.height}, ${asset.bytes} bytes) to manifest/${kind}.json.`,
  ];
  if (replaced) {
    lines.push(
      `It replaces \`${replaced}\`, which stays in the bucket for the quizzes that use it.`,
    );
  } else if (previous) {
    lines.push('The file is the same; only the data of the entry changes.');
  }
  lines.push(
    '',
    `Preview: ${url}`,
    `Source: ${asset.source}`,
    `Licence: ${asset.licence}${asset.author ? `, author: ${asset.author}` : ''}`,
  );

  await setOutput('key', asset.file);
  await setOutput('path', path);
  await setOutput('mime', asset.mime);
  await setOutput('manifest', `manifest/${kind}.json`);
  await setOutput('title', title);
  await setOutput('commit-message', `${title}\n\n${lines.join('\n')}\n`);

  await appendSummary(
    [
      `### ${asset.id}`,
      '',
      `![${asset.id}](${url})`,
      '',
      '```json',
      JSON.stringify(asset, null, 2),
      '```',
    ].join('\n'),
  );
}

main().catch((error: unknown) => fail([(error as Error).message]));
