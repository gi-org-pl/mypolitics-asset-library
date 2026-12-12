import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  buildIndex,
  readManifestTexts,
  serialiseManifest,
} from './service/manifest/manifest.service.ts';
import { validateManifestTexts } from './service/validation/validation.service.ts';

const outputDirectory = process.argv[2] ?? 'dist/manifest';

function currentCommit(): string {
  return (
    process.env.GITHUB_SHA ??
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  );
}

async function main(): Promise<void> {
  const { errors, manifests } = validateManifestTexts(
    await readManifestTexts(),
  );
  if (errors.length > 0) {
    for (const error of errors) {
      console.error(`::error::${error}`);
    }
    process.exit(1);
  }

  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  for (const manifest of manifests) {
    await writeFile(
      join(outputDirectory, `${manifest.kind}.json`),
      serialiseManifest(manifest),
    );
  }
  await writeFile(
    join(outputDirectory, 'index.json'),
    `${JSON.stringify(buildIndex(manifests, currentCommit()), null, 2)}\n`,
  );
  await copyFile('manifest.schema.json', join(outputDirectory, 'schema.json'));

  console.log(`Wrote ${manifests.length + 2} files to ${outputDirectory}.`);
}

main().catch((error: unknown) => {
  console.error(`::error::${(error as Error).message}`);
  process.exit(1);
});
