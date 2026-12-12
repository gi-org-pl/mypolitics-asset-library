import { createHash } from 'node:crypto';
import sharp, { type WebpOptions } from 'sharp';
import { optimize } from 'svgo';
import type { KindFormat } from '../../config/kinds.ts';
import { LIMITS } from '../../config/library.ts';
import type { AssetMime } from '../../types/asset.ts';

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

type UnsafeSvgPattern = {
  pattern: RegExp;
  reason: string;
};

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
  format: KindFormat,
): Promise<NormalisedFile> {
  const detected = await detectFormat(input);

  if (detected === 'svg') {
    if (format === 'photo') {
      throw new Error(
        'A photo has to be a PNG, JPEG or WebP file, not an SVG.',
      );
    }
    return normaliseSvg(input);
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

  return format === 'photo' ? normalisePhoto(input) : normaliseLogo(input);
}

async function normaliseSvg(input: Buffer): Promise<NormalisedFile> {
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

  const data = Buffer.from(optimised, 'utf8');
  if (data.length > LIMITS.logoBytes) {
    throw new Error(
      `The optimised SVG has ${data.length} bytes, more than the limit of ${LIMITS.logoBytes}.`,
    );
  }

  const metadata = await sharp(data).metadata();
  const width = Math.round(metadata.width ?? 0);
  const height = Math.round(metadata.height ?? 0);
  if (width < 1 || height < 1) {
    throw new Error('The SVG has no size and no view box.');
  }

  return {
    data,
    mime: 'image/svg+xml',
    extension: 'svg',
    width,
    height,
    hash: contentHash(data),
  };
}

async function orientedSize(input: Buffer): Promise<ImageSize> {
  const { info } = await sharp(input)
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height };
}

async function normalisePhoto(input: Buffer): Promise<NormalisedFile> {
  const { width, height } = await orientedSize(input);
  const shortSide = Math.min(width, height);
  if (shortSide < LIMITS.photoMinSide) {
    throw new Error(
      `The photo is ${width}x${height}; its shorter side has to be at least ${LIMITS.photoMinSide} px.`,
    );
  }

  const side = Math.min(LIMITS.photoSide, shortSide);
  const resized = sharp(input).rotate().resize(side, side, {
    fit: 'cover',
    position: sharp.strategy.attention,
  });

  for (const quality of [82, 75, 68, 60]) {
    const data = await resized.clone().webp({ quality, effort: 6 }).toBuffer();
    if (data.length <= LIMITS.photoBytes) {
      return {
        data,
        mime: 'image/webp',
        extension: 'webp',
        width: side,
        height: side,
        hash: contentHash(data),
      };
    }
  }

  throw new Error(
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

  const resized = sharp(input)
    .rotate()
    .resize(LIMITS.logoMaxSide, LIMITS.logoMaxSide, {
      fit: 'inside',
      withoutEnlargement: true,
    });

  const attempts: WebpOptions[] = [
    { lossless: true, effort: 6 },
    { quality: 90, alphaQuality: 100, effort: 6 },
    { quality: 80, alphaQuality: 100, effort: 6 },
  ];

  for (const options of attempts) {
    const { data, info } = await resized
      .clone()
      .webp(options)
      .toBuffer({ resolveWithObject: true });
    if (data.length <= LIMITS.logoBytes) {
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

  throw new Error(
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
