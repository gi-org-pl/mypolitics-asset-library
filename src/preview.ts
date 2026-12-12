import { parseArgs } from 'node:util';
import { appendSummary } from './infra/github/actions.client.ts';
import { changedAssets } from './service/manifest/changes.service.ts';
import { readManifestTexts } from './service/manifest/manifest.service.ts';
import {
  previewTable,
  withPreview,
} from './service/preview/preview.service.ts';
import type { ManifestFile } from './types/asset.ts';

type PullRequest = {
  body: string | null;
};

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'origin/main' },
    'pull-request': { type: 'string' },
  },
});

async function github(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`https://api.github.com/${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GITHUB_TOKEN ?? ''}`,
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(
      `GitHub answered ${response.status} to ${init.method ?? 'GET'} ${path}.`,
    );
  }
  return response;
}

async function main(): Promise<void> {
  const manifests = (await readManifestTexts()).map(
    ({ text }) => JSON.parse(text) as ManifestFile,
  );
  const table = previewTable(changedAssets(manifests, values.base));
  await appendSummary(table);

  const number = values['pull-request'];
  const repository = process.env.GITHUB_REPOSITORY;
  if (!number || !repository) {
    return;
  }

  const path = `repos/${repository}/pulls/${number}`;
  const pullRequest = (await (await github(path)).json()) as PullRequest;
  const body = withPreview(pullRequest.body ?? '', table);
  if (body !== pullRequest.body) {
    await github(path, { method: 'PATCH', body: JSON.stringify({ body }) });
    console.log(`Updated the preview of pull request #${number}.`);
  }
}

main().catch((error: unknown) => {
  console.error(`::error::${(error as Error).message}`);
  process.exit(1);
});
