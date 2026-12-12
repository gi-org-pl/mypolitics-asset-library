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
import {
  ANY_COLOUR,
  normalise,
  type CropBox,
  type Recolour,
} from '../normalisation/normalisation.service.ts';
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
  background: string;
  whiteBackground: string;
  padding: string;
  crop: string;
  recolour: string;
  knockout: string;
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

const COLOUR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function parseCrop(text: string): CropBox | undefined {
  if (!text.trim()) {
    return undefined;
  }
  const values = text.split(',').map((value) => Number(value.trim()));
  const [left, top, width, height] = values;
  if (
    values.length !== 4 ||
    left === undefined ||
    top === undefined ||
    width === undefined ||
    height === undefined ||
    !values.every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 1,
    ) ||
    width === 0 ||
    height === 0 ||
    left + width > 1.000001 ||
    top + height > 1.000001
  ) {
    throw new Error(
      `"${text}" is not a crop; write left,top,width,height as fractions of the image, such as 0,0,0.3,1.`,
    );
  }
  return { left, top, width, height };
}

export function parsePadding(text: string): number | undefined {
  if (!text.trim()) {
    return undefined;
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 0.4) {
    throw new Error(
      `"${text}" is not a padding; write a fraction from 0 to 0.4, such as 0.2.`,
    );
  }
  return value;
}

export function parseRecolour(text: string): Recolour[] {
  return text
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [from = '', to = ''] = pair.split(':').map((part) => part.trim());
      if (
        (from !== ANY_COLOUR && !COLOUR_PATTERN.test(from)) ||
        !COLOUR_PATTERN.test(to)
      ) {
        throw new Error(
          `"${pair}" is not a recolouring; write #rrggbb:#rrggbb, or *:#rrggbb for the whole logo.`,
        );
      }
      return { from: from.toLowerCase(), to: to.toLowerCase() };
    });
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
  if (request.background && !COLOUR_PATTERN.test(request.background)) {
    errors.push(
      `${label}: the background is a colour #rrggbb, not "${request.background}".`,
    );
  }
  for (const parse of [
    () => parseCrop(request.crop),
    () => parsePadding(request.padding),
    () => parseRecolour(request.recolour),
  ]) {
    try {
      parse();
    } catch (error) {
      errors.push(`${label}: ${(error as Error).message}`);
    }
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
    ...(request.background
      ? { background: request.background.toLowerCase() }
      : {}),
    ...(request.crop ? { crop: parseCrop(request.crop) } : {}),
    ...(request.padding ? { padding: parsePadding(request.padding) } : {}),
    ...(request.recolour ? { recolour: parseRecolour(request.recolour) } : {}),
    ...(request.knockout === 'true' ? { knockout: true } : {}),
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
    ...(request.background
      ? { background: request.background.toLowerCase() }
      : {}),
    ...(request.whiteBackground === 'true' ? { whiteBackground: true } : {}),
    added,
  };

  const assetErrors = validateAsset(asset, kind);
  if (assetErrors.length > 0) {
    throw new Error(assetErrors.join(' '));
  }

  return { asset, kind, data: file.data };
}
