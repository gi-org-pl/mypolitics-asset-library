import { createHash } from 'node:crypto';
import sharp, { type Sharp, type WebpOptions } from 'sharp';
import { optimize } from 'svgo';
import type { KindFormat, Shape } from '../../config/kinds.ts';
import { LIMITS } from '../../config/library.ts';
import type { AssetMime } from '../../types/asset.ts';
import { removeBackground } from '../background/background.service.ts';

export type NormalisedFile = {
  data: Buffer;
  mime: AssetMime;
  extension: 'svg' | 'webp';
  width: number;
  height: number;
  hash: string;
};

type ImageSize = {
  width: number;
  height: number;
};

export type ImageInfo = ImageSize & {
  format: string;
};

export type NormaliseOptions = {
  format: KindFormat;
  shape: Shape;
  removeBackground: boolean;
};

export type SquaredSvg = {
  svg: string;
  side: number;
};

type UnsafeSvgPattern = {
  pattern: RegExp;
  reason: string;
};

const LOGO_ATTEMPTS: WebpOptions[] = [
  { lossless: true, effort: 6 },
  { quality: 90, alphaQuality: 100, effort: 6 },
  { quality: 80, alphaQuality: 100, effort: 6 },
];

const PHOTO_ATTEMPTS: WebpOptions[] = [82, 75, 68, 60].map((quality) => ({
  quality,
  effort: 6,
}));

const RASTER_FORMATS = new Set(['png', 'jpeg', 'webp']);

const UNSAFE_SVG_PATTERNS: UnsafeSvgPattern[] = [
  { pattern: /<script\b/i, reason: 'a script' },
  { pattern: /<foreignObject\b/i, reason: 'a foreignObject element' },
  { pattern: /\son[a-z]+\s*=/i, reason: 'an event handler attribute' },
  { pattern: /javascript:/i, reason: 'a javascript: link' },
  {
    pattern: /href\s*=\s*["'](?!#|data:image\/(?:png|jpeg|webp|gif);base64,)/i,
    reason: 'a link to an external resource',
  },
  {
    pattern: /url\(\s*["']?(?!#|data:image\/)/i,
    reason: 'a CSS url() to an external resource',
  },
  { pattern: /@import\b/i, reason: 'a CSS @import' },
];

export function contentHash(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 8);
}

export function findUnsafeSvgContent(svg: string): string | undefined {
  return UNSAFE_SVG_PATTERNS.find(({ pattern }) => pattern.test(svg))?.reason;
}

export async function detectFormat(input: Buffer): Promise<string> {
  try {
    const metadata = await sharp(input).metadata();
    return metadata.format ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function normalise(
  input: Buffer,
  { format, shape, removeBackground: withoutBackground }: NormaliseOptions,
): Promise<NormalisedFile> {
  if (withoutBackground && format !== 'photo') {
    throw new Error('Only the background of a photo can be removed.');
  }
  const detected = await detectFormat(input);

  if (detected === 'svg') {
    if (format === 'photo') {
      throw new Error(
        'A photo has to be a PNG, JPEG or WebP file, not an SVG.',
      );
    }
    return normaliseSvg(input, shape);
  }

  if (!RASTER_FORMATS.has(detected)) {
    throw new Error(
      `The file is ${detected === 'unknown' ? 'not an image this library accepts' : `a ${detected} image`}; use SVG, PNG, JPEG or WebP.`,
    );
  }

  const metadata = await sharp(input).metadata();
  if ((metadata.pages ?? 1) > 1) {
    throw new Error('Animated images are not accepted.');
  }

  if (format === 'photo') {
    return normalisePhoto(input, shape, withoutBackground);
  }
  return shape === 'square' ? normaliseLogo(input) : normaliseWholeLogo(input);
}

async function normaliseSvg(
  input: Buffer,
  shape: Shape,
): Promise<NormalisedFile> {
  const original = input.toString('utf8');
  const unsafeInOriginal = findUnsafeSvgContent(original);
  if (unsafeInOriginal) {
    throw new Error(`The SVG contains ${unsafeInOriginal}.`);
  }

  const { data: optimised } = optimize(original, {
    multipass: true,
    plugins: ['preset-default', 'removeScripts'],
  });

  const unsafe = findUnsafeSvgContent(optimised);
  if (unsafe) {
    throw new Error(`The SVG contains ${unsafe}.`);
  }

  const metadata = await sharp(Buffer.from(optimised, 'utf8')).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width < 1 || height < 1) {
    throw new Error('The SVG has no size and no view box.');
  }

  if (shape === 'original') {
    const data = Buffer.from(optimised, 'utf8');
    if (data.length > LIMITS.logoBytes) {
      throw new Error(
        `The optimised SVG has ${data.length} bytes, more than the limit of ${LIMITS.logoBytes}.`,
      );
    }
    return {
      data,
      mime: 'image/svg+xml',
      extension: 'svg',
      width: Math.round(width),
      height: Math.round(height),
      hash: contentHash(data),
    };
  }

  const { svg, side } = squareSvg(optimised, width, height);
  const data = Buffer.from(svg, 'utf8');
  if (data.length > LIMITS.logoBytes) {
    throw new Error(
      `The optimised SVG has ${data.length} bytes, more than the limit of ${LIMITS.logoBytes}.`,
    );
  }

  const squared = await readImageInfo(data);
  if (squared.width !== side || squared.height !== side) {
    throw new Error(
      `The SVG could not be made square (${squared.width}x${squared.height}).`,
    );
  }

  return {
    data,
    mime: 'image/svg+xml',
    extension: 'svg',
    width: side,
    height: side,
    hash: contentHash(data),
  };
}

function round(value: number): number {
  return Number(value.toFixed(3));
}

export function squareSvg(
  svg: string,
  width: number,
  height: number,
): SquaredSvg {
  const root = /<svg\b[^>]*>/.exec(svg);
  if (!root) {
    throw new Error('The file has no <svg> element.');
  }

  const viewBox = /\sviewBox\s*=\s*["']([^"']*)["']/
    .exec(root[0])?.[1]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const [minX, minY, boxWidth, boxHeight] =
    viewBox?.length === 4 && viewBox.every(Number.isFinite)
      ? viewBox
      : [0, 0, width, height];
  if (!(boxWidth > 0 && boxHeight > 0)) {
    throw new Error('The SVG has an empty view box.');
  }

  const content = 1 - 2 * LIMITS.logoPadding;
  const boxSide = Math.max(boxWidth, boxHeight) / content;
  const side = Math.round(Math.max(width, height) / content);
  const squareBox = [
    minX - (boxSide - boxWidth) / 2,
    minY - (boxSide - boxHeight) / 2,
    boxSide,
    boxSide,
  ]
    .map(round)
    .join(' ');

  const attributes = root[0]
    .replace(
      /\s(?:width|height|viewBox|preserveAspectRatio)\s*=\s*(?:"[^"]*"|'[^']*')/g,
      '',
    )
    .replace(
      /^<svg\b/,
      `<svg width="${side}" height="${side}" viewBox="${squareBox}"`,
    );
  return {
    side,
    svg:
      svg.slice(0, root.index) +
      attributes +
      svg.slice(root.index + root[0].length),
  };
}

async function orientedSize(input: Buffer): Promise<ImageSize> {
  const { info } = await sharp(input)
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height };
}

async function normalisePhoto(
  input: Buffer,
  shape: Shape,
  withoutBackground: boolean,
): Promise<NormalisedFile> {
  const { width, height } = await orientedSize(input);
  const shortSide = Math.min(width, height);
  if (shortSide < LIMITS.photoMinSide) {
    throw new Error(
      `The photo is ${width}x${height}; its shorter side has to be at least ${LIMITS.photoMinSide} px.`,
    );
  }

  const side = Math.min(LIMITS.photoSide, shortSide);
  const resized =
    shape === 'square'
      ? sharp(input).rotate().resize(side, side, {
          fit: 'cover',
          position: sharp.strategy.attention,
        })
      : sharp(input).rotate().resize(LIMITS.photoSide, LIMITS.photoSide, {
          fit: 'inside',
          withoutEnlargement: true,
        });
  const prepared = withoutBackground
    ? sharp(await removeBackground(await resized.png().toBuffer()))
    : resized;

  return encodeWebp(
    prepared,
    PHOTO_ATTEMPTS,
    LIMITS.photoBytes,
    `The photo stays above ${LIMITS.photoBytes} bytes even at the lowest quality.`,
  );
}

async function normaliseLogo(input: Buffer): Promise<NormalisedFile> {
  const size = await orientedSize(input);
  if (Math.max(size.width, size.height) < LIMITS.logoMinSide) {
    throw new Error(
      `The image is ${size.width}x${size.height}; its longer side has to be at least ${LIMITS.logoMinSide} px.`,
    );
  }

  const content = 1 - 2 * LIMITS.logoPadding;
  const side = Math.min(
    LIMITS.logoMaxSide,
    Math.round(Math.max(size.width, size.height) / content),
  );
  const inner = Math.round(side * content);
  const before = Math.floor((side - inner) / 2);
  const after = side - inner - before;
  const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
  const resized = sharp(
    await sharp(input)
      .rotate()
      .resize(inner, inner, { fit: 'contain', background: transparent })
      .png()
      .toBuffer(),
  ).extend({
    top: before,
    bottom: after,
    left: before,
    right: after,
    background: transparent,
  });

  return encodeWebp(
    resized,
    LOGO_ATTEMPTS,
    LIMITS.logoBytes,
    `The logo stays above ${LIMITS.logoBytes} bytes even at the lowest quality; use an SVG or a simpler image.`,
  );
}

async function encodeWebp(
  image: Sharp,
  attempts: WebpOptions[],
  maxBytes: number,
  tooLarge: string,
): Promise<NormalisedFile> {
  for (const options of attempts) {
    const { data, info } = await image
      .clone()
      .webp(options)
      .toBuffer({ resolveWithObject: true });
    if (data.length <= maxBytes) {
      return {
        data,
        mime: 'image/webp',
        extension: 'webp',
        width: info.width,
        height: info.height,
        hash: contentHash(data),
      };
    }
  }
  throw new Error(tooLarge);
}

async function normaliseWholeLogo(input: Buffer): Promise<NormalisedFile> {
  const size = await orientedSize(input);
  if (Math.max(size.width, size.height) < LIMITS.logoMinSide) {
    throw new Error(
      `The image is ${size.width}x${size.height}; its longer side has to be at least ${LIMITS.logoMinSide} px.`,
    );
  }
  const resized = sharp(input)
    .rotate()
    .resize(LIMITS.logoMaxSide, LIMITS.logoMaxSide, {
      fit: 'inside',
      withoutEnlargement: true,
    });
  return encodeWebp(
    resized,
    LOGO_ATTEMPTS,
    LIMITS.logoBytes,
    `The logo stays above ${LIMITS.logoBytes} bytes even at the lowest quality; use an SVG or a simpler image.`,
  );
}

export async function readImageInfo(data: Buffer): Promise<ImageInfo> {
  const metadata = await sharp(data).metadata();
  return {
    format: metadata.format ?? 'unknown',
    width: Math.round(metadata.width ?? 0),
    height: Math.round(metadata.height ?? 0),
  };
}
