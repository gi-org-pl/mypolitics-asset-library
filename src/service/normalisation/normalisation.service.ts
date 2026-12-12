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

export type CropBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type NormaliseOptions = {
  format: KindFormat;
  shape: Shape;
  removeBackground: boolean;
  background?: string;
  crop?: CropBox;
};

type SquareOptions = {
  background?: string;
};

type ViewBox = [number, number, number, number];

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
  source: Buffer,
  {
    format,
    shape,
    removeBackground: withoutBackground,
    background,
    crop,
  }: NormaliseOptions,
): Promise<NormalisedFile> {
  if (withoutBackground && format !== 'photo') {
    throw new Error('Only the background of a photo can be removed.');
  }
  if (background && (format !== 'logo' || shape !== 'square')) {
    throw new Error('Only a square logo can have a background colour.');
  }
  const detected = await detectFormat(source);

  if (detected === 'svg') {
    if (format === 'photo') {
      throw new Error(
        'A photo has to be a PNG, JPEG or WebP file, not an SVG.',
      );
    }
    return normaliseSvg(source, shape, { background }, crop);
  }

  if (!RASTER_FORMATS.has(detected)) {
    throw new Error(
      `The file is ${detected === 'unknown' ? 'not an image this library accepts' : `a ${detected} image`}; use SVG, PNG, JPEG or WebP.`,
    );
  }

  const metadata = await sharp(source).metadata();
  if ((metadata.pages ?? 1) > 1) {
    throw new Error('Animated images are not accepted.');
  }
  const input = crop ? await cropRaster(source, crop) : source;

  if (format === 'photo') {
    return normalisePhoto(input, shape, withoutBackground);
  }
  return shape === 'square'
    ? normaliseLogo(input, background)
    : normaliseWholeLogo(input);
}

function checkCrop(crop: CropBox): void {
  const { left, top, width, height } = crop;
  const valid =
    [left, top, width, height].every((value) => Number.isFinite(value)) &&
    left >= 0 &&
    top >= 0 &&
    width > 0 &&
    height > 0 &&
    left + width <= 1.000001 &&
    top + height <= 1.000001;
  if (!valid) {
    throw new Error(
      'The crop is left,top,width,height as fractions of the image, inside it.',
    );
  }
}

async function cropRaster(input: Buffer, crop: CropBox): Promise<Buffer> {
  checkCrop(crop);
  const oriented = await sharp(input)
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = oriented.info;
  const left = Math.round(crop.left * width);
  const top = Math.round(crop.top * height);
  return sharp(oriented.data)
    .extract({
      left,
      top,
      width: Math.min(
        width - left,
        Math.max(1, Math.round(crop.width * width)),
      ),
      height: Math.min(
        height - top,
        Math.max(1, Math.round(crop.height * height)),
      ),
    })
    .png()
    .toBuffer();
}

function readViewBox(root: string, width: number, height: number): ViewBox {
  const values = /\sviewBox\s*=\s*["']([^"']*)["']/
    .exec(root)?.[1]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const box: ViewBox =
    values?.length === 4 && values.every(Number.isFinite)
      ? [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0]
      : [0, 0, width, height];
  if (!(box[2] > 0 && box[3] > 0)) {
    throw new Error('The SVG has an empty view box.');
  }
  return box;
}

function svgRoot(svg: string): RegExpExecArray {
  const root = /<svg\b[^>]*>/.exec(svg);
  if (!root) {
    throw new Error('The file has no <svg> element.');
  }
  return root;
}

function replaceRoot(
  svg: string,
  root: RegExpExecArray,
  attributes: string,
): string {
  const element = root[0]
    .replace(
      /\s(?:x|y|width|height|viewBox|preserveAspectRatio|overflow)\s*=\s*(?:"[^"]*"|'[^']*')/g,
      '',
    )
    .replace(/^<svg\b/, `<svg ${attributes}`);
  return (
    svg.slice(0, root.index) + element + svg.slice(root.index + root[0].length)
  );
}

export function cropSvg(
  svg: string,
  width: number,
  height: number,
  crop: CropBox,
): string {
  checkCrop(crop);
  const root = svgRoot(svg);
  const [minX, minY, boxWidth, boxHeight] = readViewBox(root[0], width, height);
  const box = [
    minX + crop.left * boxWidth,
    minY + crop.top * boxHeight,
    crop.width * boxWidth,
    crop.height * boxHeight,
  ].map(round);
  const outerWidth = round(crop.width * width);
  const outerHeight = round(crop.height * height);
  const element = svg.slice(root.index);
  const nested = replaceRoot(
    element,
    svgRoot(element),
    `x="0" y="0" width="${outerWidth}" height="${outerHeight}" viewBox="${box.join(' ')}" preserveAspectRatio="none" overflow="hidden"`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${outerWidth}" height="${outerHeight}" viewBox="0 0 ${outerWidth} ${outerHeight}">${nested}</svg>`;
}

async function normaliseSvg(
  input: Buffer,
  shape: Shape,
  options: SquareOptions,
  crop: CropBox | undefined,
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

  const size = await sharp(Buffer.from(optimised, 'utf8')).metadata();
  if ((size.width ?? 0) < 1 || (size.height ?? 0) < 1) {
    throw new Error('The SVG has no size and no view box.');
  }
  const cropped = crop
    ? cropSvg(optimised, size.width ?? 0, size.height ?? 0, crop)
    : optimised;
  const metadata = crop
    ? await sharp(Buffer.from(cropped, 'utf8')).metadata()
    : size;
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;

  if (shape === 'original') {
    const data = Buffer.from(cropped, 'utf8');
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

  const { svg, side } = squareSvg(cropped, width, height, options);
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
  { background }: SquareOptions = {},
): SquaredSvg {
  const root = svgRoot(svg);
  const [minX, minY, boxWidth, boxHeight] = readViewBox(root[0], width, height);
  const padding = background ? LIMITS.tilePadding : LIMITS.logoPadding;
  const content = 1 - 2 * padding;
  const side = Math.round(Math.max(width, height) / content);

  if (background) {
    const inset = round(side * padding);
    const inner = round(side - 2 * inset);
    const element = svg.slice(root.index);
    const nested = replaceRoot(
      element,
      svgRoot(element),
      `x="${inset}" y="${inset}" width="${inner}" height="${inner}" viewBox="${[minX, minY, boxWidth, boxHeight].map(round).join(' ')}" preserveAspectRatio="xMidYMid meet" overflow="hidden"`,
    );
    return {
      side,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}"><rect width="${side}" height="${side}" fill="${background}"/>${nested}</svg>`,
    };
  }

  const boxSide = Math.max(boxWidth, boxHeight) / content;
  const squareBox = [
    minX - (boxSide - boxWidth) / 2,
    minY - (boxSide - boxHeight) / 2,
    boxSide,
    boxSide,
  ]
    .map(round)
    .join(' ');
  return {
    side,
    svg: replaceRoot(
      svg,
      root,
      `width="${side}" height="${side}" viewBox="${squareBox}"`,
    ),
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

async function normaliseLogo(
  input: Buffer,
  background: string | undefined,
): Promise<NormalisedFile> {
  const size = await orientedSize(input);
  if (Math.max(size.width, size.height) < LIMITS.logoMinSide) {
    throw new Error(
      `The image is ${size.width}x${size.height}; its longer side has to be at least ${LIMITS.logoMinSide} px.`,
    );
  }

  const content =
    1 - 2 * (background ? LIMITS.tilePadding : LIMITS.logoPadding);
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
  const tile = background
    ? sharp(await resized.png().toBuffer()).flatten({ background })
    : resized;

  return encodeWebp(
    tile,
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
