import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isKindName, KINDS } from './config/kinds.ts';
import { isLicenceId, LICENCES } from './config/licences.ts';
import { LIBRARY_PREFIX, PUBLIC_BASE_URL } from './config/library.ts';
import { appendSummary, setOutput } from './infra/github/actions.client.ts';
import { fetchFile } from './infra/http/http.client.ts';
import {
  readManifest,
  readManifestTexts,
  sameAsset,
  upsertAsset,
  writeManifest,
} from './service/manifest/manifest.service.ts';
import { normalise } from './service/normalisation/normalisation.service.ts';
import {
  validateAsset,
  validateId,
  validateManifestTexts,
} from './service/validation/validation.service.ts';
import type { Asset } from './types/asset.ts';

type AddAssetInput = {
  id: string;
  kind: string;
  fileUrl: string;
  source: string;
  author: string;
  licence: string;
  namePl: string;
  nameEn: string;
};

const OUTPUT_DIRECTORY = 'out';

function readInput(): AddAssetInput {
  const value = (name: string) => (process.env[`INPUT_${name}`] ?? '').trim();
  return {
    id: value('ID'),
    kind: value('KIND'),
    fileUrl: value('FILE_URL'),
    source: value('SOURCE'),
    author: value('AUTHOR'),
    licence: value('LICENCE'),
    namePl: value('NAME_PL'),
    nameEn: value('NAME_EN'),
  };
}

function validateInput(input: AddAssetInput): string[] {
  const errors: string[] = [];
  if (!isKindName(input.kind)) {
    errors.push(
      `Unknown kind "${input.kind}"; use one of ${Object.keys(KINDS).join(', ')}.`,
    );
  }
  errors.push(...validateId(input.id, input.kind));
  if (!isLicenceId(input.licence)) {
    errors.push(
      `Unknown licence "${input.licence}"; use one of ${Object.keys(LICENCES).join(', ')}.`,
    );
  }
  if (!input.namePl) {
    errors.push('The Polish name is required.');
  }
  for (const [name, url] of [
    ['file_url', input.fileUrl],
    ['source', input.source],
  ] as const) {
    if (url && !/^https:\/\/\S+$/.test(url)) {
      errors.push(`${name} has to be an https:// address.`);
    }
  }
  if (!input.fileUrl) {
    errors.push('file_url is required.');
  }
  return errors;
}

function fail(errors: string[]): never {
  for (const error of errors) {
    console.error(`::error::${error}`);
  }
  process.exit(1);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const input = readInput();
  const inputErrors = validateInput(input);
  if (inputErrors.length > 0 || !isKindName(input.kind)) {
    fail(inputErrors);
  }

  const kind = input.kind;
  const downloaded = await fetchFile(input.fileUrl);
  const file = await normalise(downloaded.data, KINDS[kind].format);
  const key = `${LIBRARY_PREFIX}${input.id}.${file.hash}.${file.extension}`;

  const asset: Asset = {
    id: input.id,
    file: key,
    mime: file.mime,
    width: file.width,
    height: file.height,
    bytes: file.data.length,
    name: { pl: input.namePl, ...(input.nameEn ? { en: input.nameEn } : {}) },
    source: input.source || input.fileUrl,
    ...(input.author ? { author: input.author } : {}),
    licence: input.licence,
    added: today(),
  };

  const assetErrors = validateAsset(asset, kind);
  if (assetErrors.length > 0) {
    fail(assetErrors);
  }

  const { manifest, previous } = upsertAsset(await readManifest(kind), asset);
  if (previous && sameAsset(previous, asset)) {
    fail([
      `${asset.id} is already in the library with the same file and the same data.`,
    ]);
  }

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  const path = join(OUTPUT_DIRECTORY, basename(key));
  await writeFile(path, file.data);
  await writeManifest(manifest);

  const { errors } = validateManifestTexts(await readManifestTexts());
  if (errors.length > 0) {
    fail(errors);
  }

  const url = `${PUBLIC_BASE_URL}${key}`;
  const replaced =
    previous && previous.file !== key ? previous.file : undefined;
  const title = previous
    ? `feat: Update ${asset.id} in the asset library`
    : `feat: Add ${asset.id} to the asset library`;
  const lines = [
    `Adds \`${key}\` (${asset.mime}, ${asset.width}x${asset.height}, ${asset.bytes} bytes) to manifest/${kind}.json.`,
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
  const body = lines.join('\n');

  await setOutput('key', key);
  await setOutput('path', path);
  await setOutput('mime', asset.mime);
  await setOutput('manifest', `manifest/${kind}.json`);
  await setOutput('commit-message', `${title}\n\n${body}\n`);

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
