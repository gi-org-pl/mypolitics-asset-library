import {
  DEFAULT_OPTION,
  isKindName,
  isShape,
  KINDS,
  type KindName,
  type Shape,
} from '../../config/kinds.ts';
import { isLicenceId, LICENCES } from '../../config/licences.ts';
import { LIBRARY_PREFIX } from '../../config/library.ts';
import { fetchFile, type FetchedFile } from '../../infra/http/http.client.ts';
import type { Asset } from '../../types/asset.ts';
import { normalise } from '../normalisation/normalisation.service.ts';
import { validateAsset, validateId } from '../validation/validation.service.ts';

export type AssetRequest = {
  id: string;
  kind: string;
  fileUrl: string;
  source: string;
  author: string;
  licence: string;
  name: string;
  shape: string;
  removeBackground: string;
  refs: Record<string, string>;
};

export type BuiltAsset = {
  asset: Asset;
  kind: KindName;
  data: Buffer;
};

export type Downloader = (url: string) => Promise<FetchedFile>;

const REF_KEY_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const REF_VALUE_PATTERN = /^\S{1,100}$/;

const URL_PATTERN = /^https:\/\/\S+$/;

const SWITCHES = ['true', 'false'];

export function resolveShape(request: AssetRequest, kind: KindName): Shape {
  return isShape(request.shape) ? request.shape : KINDS[kind].shape;
}

export function resolveRemoveBackground(
  request: AssetRequest,
  kind: KindName,
): boolean {
  return SWITCHES.includes(request.removeBackground)
    ? request.removeBackground === 'true'
    : KINDS[kind].removeBackground;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parseRefs(text: string): Record<string, string> {
  const refs: Record<string, string> = {};
  for (const pair of text.split(',')) {
    const trimmed = pair.trim();
    if (!trimmed) {
      continue;
    }
    const separator = trimmed.indexOf('=');
    if (separator < 1) {
      throw new Error(
        `"${trimmed}" is not a reference; write system=id, such as sejm=10/123.`,
      );
    }
    refs[trimmed.slice(0, separator).trim()] = trimmed
      .slice(separator + 1)
      .trim();
  }
  return refs;
}

export function validateRequest(request: AssetRequest): string[] {
  const errors: string[] = [];
  const label = request.id || '(no id)';
  if (!isKindName(request.kind)) {
    errors.push(
      `${label}: unknown kind "${request.kind}"; use one of ${Object.keys(KINDS).join(', ')}.`,
    );
  }
  errors.push(...validateId(request.id, request.kind));
  if (!isLicenceId(request.licence)) {
    errors.push(
      `${label}: unknown licence "${request.licence}"; use one of ${Object.keys(LICENCES).join(', ')}.`,
    );
  }
  if (
    request.shape &&
    request.shape !== DEFAULT_OPTION &&
    !isShape(request.shape)
  ) {
    errors.push(
      `${label}: unknown shape "${request.shape}"; use ${DEFAULT_OPTION}, original or square.`,
    );
  }
  if (
    request.removeBackground &&
    request.removeBackground !== DEFAULT_OPTION &&
    !SWITCHES.includes(request.removeBackground)
  ) {
    errors.push(
      `${label}: remove_background is ${DEFAULT_OPTION}, true or false, not "${request.removeBackground}".`,
    );
  }
  if (!request.name) {
    errors.push(`${label}: the name is required.`);
  }
  if (!URL_PATTERN.test(request.fileUrl)) {
    errors.push(`${label}: the file address has to be an https:// address.`);
  }
  if (request.source && !URL_PATTERN.test(request.source)) {
    errors.push(`${label}: the source has to be an https:// address.`);
  }
  for (const [key, value] of Object.entries(request.refs)) {
    if (!REF_KEY_PATTERN.test(key) || !REF_VALUE_PATTERN.test(value)) {
      errors.push(
        `${label}: the reference ${key}=${value} needs a lowercase system name and an id without spaces.`,
      );
    }
  }
  return errors;
}

export async function buildAsset(
  request: AssetRequest,
  added: string,
  download: Downloader = fetchFile,
): Promise<BuiltAsset> {
  const requestErrors = validateRequest(request);
  if (requestErrors.length > 0 || !isKindName(request.kind)) {
    throw new Error(requestErrors.join(' '));
  }

  const kind = request.kind;
  const downloaded = await download(request.fileUrl);
  const file = await normalise(downloaded.data, {
    format: KINDS[kind].format,
    shape: resolveShape(request, kind),
    removeBackground: resolveRemoveBackground(request, kind),
  });

  const asset: Asset = {
    id: request.id,
    file: `${LIBRARY_PREFIX}${request.id}.${file.hash}.${file.extension}`,
    mime: file.mime,
    width: file.width,
    height: file.height,
    bytes: file.data.length,
    name: request.name,
    source: request.source || request.fileUrl,
    ...(request.author ? { author: request.author } : {}),
    licence: request.licence,
    ...(Object.keys(request.refs).length > 0 ? { refs: request.refs } : {}),
    added,
  };

  const assetErrors = validateAsset(asset, kind);
  if (assetErrors.length > 0) {
    throw new Error(assetErrors.join(' '));
  }

  return { asset, kind, data: file.data };
}
