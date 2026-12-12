import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { parse } from 'yaml';
import {
  DEFAULT_OPTION,
  isKindName,
  KINDS,
  SHAPES,
} from '../../config/kinds.ts';
import { isLicenceId, LICENCES } from '../../config/licences.ts';
import { LIBRARY_PREFIX, LIMITS } from '../../config/library.ts';
import type { Asset, ManifestFile } from '../../types/asset.ts';
import {
  compareIds,
  serialiseManifest,
  type ManifestText,
} from '../manifest/manifest.service.ts';

export type ManifestValidation = {
  errors: string[];
  manifests: ManifestFile[];
};

type WorkflowInput = {
  options?: unknown;
};

type AddAssetWorkflow = {
  on?: { workflow_dispatch?: { inputs?: Record<string, WorkflowInput> } };
};

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)+$/;

const EXTENSIONS: Record<Asset['mime'], string> = {
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
};

const schema = JSON.parse(
  readFileSync(
    new URL('../../../manifest.schema.json', import.meta.url),
    'utf8',
  ),
) as object;

const validateSchema = new Ajv({ allErrors: true }).compile<ManifestFile>(
  schema,
);

export function isWhite(colour: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((start) =>
    parseInt(colour.slice(start, start + 2), 16),
  );
  return (red ?? 0) > 235 && (green ?? 0) > 235 && (blue ?? 0) > 235;
}

export function validateId(id: string, kind: string): string[] {
  const errors: string[] = [];
  if (!ID_PATTERN.test(id)) {
    errors.push(
      `${id}: an id is lowercase letters and digits in at least two words joined with "-", such as "${kind}-example".`,
    );
  }
  if (!id.startsWith(`${kind}-`)) {
    errors.push(
      `${id}: the id of a ${kind} asset has to start with "${kind}-".`,
    );
  }
  if (id.length > LIMITS.idLength) {
    errors.push(`${id}: an id has at most ${LIMITS.idLength} characters.`);
  }
  return errors;
}

export function validateAsset(asset: Asset, kind: string): string[] {
  const errors = validateId(asset.id, kind);
  const prefix = `${asset.id}:`;

  const extension = EXTENSIONS[asset.mime];
  const filePattern = new RegExp(
    `^${LIBRARY_PREFIX.replace(/\//g, '\\/')}${asset.id}\\.[0-9a-f]{8}\\.${extension}$`,
  );
  if (!filePattern.test(asset.file)) {
    errors.push(
      `${prefix} the file has to be ${LIBRARY_PREFIX}${asset.id}.<8 hex characters of its SHA-256>.${extension}, not ${asset.file}.`,
    );
  }

  if (asset.background && asset.width !== asset.height) {
    errors.push(`${prefix} a logo on a background is square.`);
  }

  if (isKindName(kind)) {
    if (
      KINDS[kind].requiresBackground &&
      asset.background &&
      isWhite(asset.background) &&
      !asset.whiteBackground
    ) {
      errors.push(
        `${prefix} a ${kind} logo is never on white; use the party colour, or set whiteBackground where white is the deliberate exception.`,
      );
    }
    if (KINDS[kind].requiresBackground && !asset.background) {
      errors.push(
        `${prefix} a ${kind} logo is a square on a background colour; set its background.`,
      );
    }
    const format = KINDS[kind].format;
    if (format === 'photo') {
      if (asset.mime !== 'image/webp') {
        errors.push(`${prefix} a photo has to be a WebP file.`);
      }
      if (Math.max(asset.width, asset.height) > LIMITS.photoSide) {
        errors.push(`${prefix} a photo is at most ${LIMITS.photoSide} px.`);
      }
      if (asset.bytes > LIMITS.photoBytes) {
        errors.push(
          `${prefix} a photo has at most ${LIMITS.photoBytes} bytes.`,
        );
      }
    } else {
      if (
        asset.mime === 'image/webp' &&
        Math.max(asset.width, asset.height) > LIMITS.logoMaxSide
      ) {
        errors.push(
          `${prefix} a raster logo is at most ${LIMITS.logoMaxSide} px.`,
        );
      }
      if (asset.bytes > LIMITS.logoBytes) {
        errors.push(`${prefix} a logo has at most ${LIMITS.logoBytes} bytes.`);
      }
    }
  }

  if (!isLicenceId(asset.licence)) {
    errors.push(
      `${prefix} unknown licence "${asset.licence}"; use one of ${Object.keys(LICENCES).join(', ')}.`,
    );
  } else {
    const licence = LICENCES[asset.licence];
    const kinds: readonly string[] | undefined =
      'kinds' in licence ? licence.kinds : undefined;
    if (kinds && !kinds.includes(kind)) {
      errors.push(
        `${prefix} the licence ${asset.licence} is only for ${kinds.join(', ')} assets.`,
      );
    }
    if (licence.attribution && !asset.author) {
      errors.push(
        `${prefix} the licence ${asset.licence} requires the author.`,
      );
    }
  }

  return errors;
}

export function validateManifestTexts(
  texts: ManifestText[],
): ManifestValidation {
  const errors: string[] = [];
  const manifests: ManifestFile[] = [];
  const seen = new Map<string, string>();

  const files = new Set(texts.map(({ kind }) => kind));
  for (const kind of Object.keys(KINDS)) {
    if (!files.has(kind)) {
      errors.push(
        `manifest/${kind}.json is missing; every kind has its own file, even an empty one.`,
      );
    }
  }

  for (const { kind, text } of texts) {
    const file = `manifest/${kind}.json`;
    if (!isKindName(kind)) {
      errors.push(
        `${file}: "${kind}" is not a kind; add it to src/config/kinds.ts first.`,
      );
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      errors.push(`${file}: not valid JSON (${(error as Error).message}).`);
      continue;
    }

    if (!validateSchema(parsed)) {
      for (const error of validateSchema.errors ?? []) {
        errors.push(`${file}: ${error.instancePath || '/'} ${error.message}.`);
      }
      continue;
    }

    const manifest = parsed;
    if (manifest.kind !== kind) {
      errors.push(`${file}: "kind" has to be "${kind}".`);
    }
    if (serialiseManifest(manifest) !== text) {
      errors.push(
        `${file}: not in the canonical form (two-space JSON, one final newline); run "npm run validate -- --fix".`,
      );
    }

    manifest.assets.forEach((asset, index) => {
      const next = manifest.assets[index + 1];
      if (next && compareIds(asset.id, next.id) >= 0) {
        errors.push(
          `${file}: the assets have to be sorted by id, with no repeats (${asset.id}, ${next.id}).`,
        );
      }
      const other = seen.get(asset.id);
      if (other && other !== file) {
        errors.push(`${asset.id}: listed in both ${other} and ${file}.`);
      }
      seen.set(asset.id, file);
      errors.push(
        ...validateAsset(asset, kind).map((error) => `${file}: ${error}`),
      );
    });

    manifests.push(manifest);
  }

  return { errors, manifests };
}

export function validateWorkflowOptions(workflowText: string): string[] {
  const workflow = parse(workflowText) as AddAssetWorkflow;
  const inputs = workflow.on?.workflow_dispatch?.inputs ?? {};
  const errors: string[] = [];

  const expected: Record<string, string[]> = {
    kind: Object.keys(KINDS),
    licence: Object.keys(LICENCES),
    shape: [DEFAULT_OPTION, ...SHAPES],
    remove_background: [DEFAULT_OPTION, 'true', 'false'],
  };

  for (const [input, values] of Object.entries(expected)) {
    const options = inputs[input]?.options;
    if (!Array.isArray(options) || options.join('\n') !== values.join('\n')) {
      errors.push(
        `.github/workflows/add-asset.yaml: the options of "${input}" have to be exactly ${values.join(', ')}, in this order.`,
      );
    }
  }

  return errors;
}
