import { createHash } from 'node:crypto';
import sharp, { type Sharp, type WebpOptions } from 'sharp';
import { optimize } from 'svgo';
import type { KindFormat, Shape } from '../../config/kinds.ts';
import { LIMITS } from '../../config/library.ts';
import type { AssetMime } from '../../types/asset.ts';
import { removeBackground } from '../background/background.service.ts';
import { detectFaces, mainFace, type Face } from '../face/face.service.ts';
import {
  framingProblems,
  portraitFrame,
  subjectOf,
  type Mask as AlphaMask,
} from '../portrait/portrait.service.ts';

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

export type Recolour = {
  from: string;
  to: string;
};

export type NormaliseOptions = {
  format: KindFormat;
  shape: Shape;
  removeBackground: boolean;
  background?: string;
  padding?: number;
  crop?: CropBox;
  recolour?: Recolour[];
  knockout?: boolean;
};

type SquareOptions = {
  background?: string;
  padding?: number;
};

type TrimInfo = {
  left: number;
  top: number;
  width: number;
  height: number;
  renderedWidth: number;
  renderedHeight: number;
};

export const ANY_COLOUR = '*';

const NOT_COLOURS = new Set([
  'none',
  'currentcolor',
  'transparent',
  'inherit',
  'url',
]);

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
    padding,
    crop,
    recolour,
    knockout,
  }: NormaliseOptions,
): Promise<NormalisedFile> {
  if (withoutBackground && format !== 'photo') {
    throw new Error('Only the background of a photo can be removed.');
  }
  if (background && (format !== 'logo' || shape !== 'square')) {
    throw new Error('Only a square logo can have a background colour.');
  }
  if (padding !== undefined && !background) {
    throw new Error('Only a logo on a background colour takes a padding.');
  }
  if (recolour?.length && format !== 'logo') {
    throw new Error('Only a logo can be recoloured.');
  }
  const detected = await detectFormat(source);

  if (detected === 'svg') {
    if (format === 'photo') {
      throw new Error(
        'A photo has to be a PNG, JPEG or WebP file, not an SVG.',
      );
    }
    return normaliseSvg(source, shape, { background, padding }, crop, recolour);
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
  const cropped = crop ? await cropRaster(source, crop) : source;
  const cut = knockout ? await knockoutRaster(cropped) : cropped;
  const input = recolour?.length ? await recolourRaster(cut, recolour) : cut;

  if (format === 'photo') {
    return normalisePhoto(input, shape, withoutBackground);
  }
  return shape === 'square'
    ? normaliseLogo(input, { background, padding })
    : normaliseWholeLogo(input);
}

function expandHex(colour: string): string {
  const value = colour.toLowerCase();
  return /^#[0-9a-f]{3}$/.test(value)
    ? `#${[...value.slice(1)].map((digit) => digit + digit).join('')}`
    : value;
}

export function recolourSvg(svg: string, recolour: Recolour[]): string {
  const mapped = svg.replace(
    /((?:fill|stroke|stop-color)\s*(?:=\s*["']|:\s*))(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)/g,
    (match: string, prefix: string, colour: string) => {
      if (NOT_COLOURS.has(colour.toLowerCase())) {
        return match;
      }
      const value = expandHex(colour);
      const rule = recolour.find(
        ({ from }) => from === ANY_COLOUR || expandHex(from) === value,
      );
      return rule ? `${prefix}${rule.to}` : match;
    },
  );
  const any = recolour.find(
    ({ from }) => from === ANY_COLOUR || expandHex(from) === '#000000',
  );
  if (!any) {
    return mapped;
  }
  const root = svgRoot(mapped);
  const element = root[0]
    .replace(/\sfill\s*=\s*(?:"[^"]*"|'[^']*')/g, '')
    .replace(/^<svg\b/, `<svg fill="${any.to}"`);
  return (
    mapped.slice(0, root.index) +
    element +
    mapped.slice(root.index + root[0].length)
  );
}

function colourOf(hex: string): number[] {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
}

function distance(
  pixel: ArrayLike<number>,
  offset: number,
  colour: number[],
): number {
  return (
    Math.abs((pixel[offset] ?? 0) - (colour[0] ?? 0)) +
    Math.abs((pixel[offset + 1] ?? 0) - (colour[1] ?? 0)) +
    Math.abs((pixel[offset + 2] ?? 0) - (colour[2] ?? 0))
  );
}

async function recolourRaster(
  input: Buffer,
  recolour: Recolour[],
): Promise<Buffer> {
  const { data, info } = await sharp(input)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = info.width * info.height;
  let transparent = 0;
  for (let index = 0; index < pixels; index++) {
    if ((data[index * 4 + 3] ?? 0) < 255) {
      transparent++;
    }
  }
  if (transparent === 0) {
    throw new Error(
      'A raster logo needs a transparent background to be recoloured; add knockout to cut out a plain one.',
    );
  }
  const rules = recolour.map(({ from, to }) => ({
    from: from === ANY_COLOUR ? undefined : colourOf(from),
    to: colourOf(to),
  }));
  for (let index = 0; index < pixels; index++) {
    const offset = index * 4;
    if ((data[offset + 3] ?? 0) === 0) {
      continue;
    }
    const rule = rules.find(
      ({ from }) => !from || distance(data, offset, from) < 90,
    );
    if (rule) {
      data[offset] = rule.to[0] ?? 0;
      data[offset + 1] = rule.to[1] ?? 0;
      data[offset + 2] = rule.to[2] ?? 0;
    }
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

async function knockoutRaster(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const corner = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
  const visited = new Uint8Array(width * height);
  const queue = [0, width - 1, (height - 1) * width, height * width - 1];
  while (queue.length > 0) {
    const index = queue.pop() ?? 0;
    if (visited[index] || distance(data, index * 4, corner) >= 60) {
      continue;
    }
    visited[index] = 1;
    data[index * 4 + 3] = 0;
    const x = index % width;
    if (x > 0) queue.push(index - 1);
    if (x < width - 1) queue.push(index + 1);
    if (index >= width) queue.push(index - width);
    if (index < (height - 1) * width) queue.push(index + width);
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

type Mask = {
  inside: (x: number, y: number) => boolean;
  width: number;
  height: number;
};

async function markMask(image: Buffer, size = 400): Promise<Mask> {
  const { data, info } = await sharp(image, { limitInputPixels: false })
    .resize(size, size, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const at = (x: number, y: number, channel: number): number =>
    data[(y * width + x) * 4 + channel] ?? 0;
  const corners: [number, number][] = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const transparent = corners.some(([x, y]) => at(x, y, 3) < 16);
  const corner = [at(0, 0, 0), at(0, 0, 1), at(0, 0, 2)];
  return {
    width,
    height,
    inside: (x, y) =>
      transparent
        ? at(x, y, 3) >= 16
        : Math.abs(at(x, y, 0) - (corner[0] ?? 0)) +
            Math.abs(at(x, y, 1) - (corner[1] ?? 0)) +
            Math.abs(at(x, y, 2) - (corner[2] ?? 0)) >=
          30,
  };
}

export async function markShare(image: Buffer): Promise<number> {
  const { inside, width, height } = await markMask(image);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (inside(x, y)) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) {
    return Math.min(
      LIMITS.tileMaxShare,
      LIMITS.tileFitRadius /
        (Math.hypot(width, height) / 2 / Math.max(width, height)),
    );
  }
  const centreX = (left + right + 1) / 2;
  const centreY = (top + bottom + 1) / 2;
  const longer = Math.max(right - left + 1, bottom - top + 1);
  let reach = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (inside(x, y)) {
        reach = Math.max(
          reach,
          Math.hypot(x + 0.5 - centreX, y + 0.5 - centreY) / longer,
        );
      }
    }
  }
  return Math.min(LIMITS.tileMaxShare, LIMITS.tileFitRadius / reach);
}

export async function checkTileFit(
  tile: Buffer,
  background: string,
): Promise<string[]> {
  const size = 400;
  const { data } = await sharp(tile, { limitInputPixels: false })
    .resize(size, size)
    .flatten({ background })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const colour = [1, 3, 5].map((start) =>
    parseInt(background.slice(start, start + 2), 16),
  );
  let left = size;
  let top = size;
  let right = -1;
  let bottom = -1;
  let outside = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (distance(data, (y * size + x) * 3, colour) < 40) {
        continue;
      }
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (
        Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) >
        LIMITS.tileCheckRadius * size
      ) {
        outside++;
      }
    }
  }
  if (right < 0) {
    return ['the tile shows nothing but its background'];
  }
  const errors: string[] = [];
  if (outside > 0) {
    errors.push(
      `${outside} px of the logo lie outside the circle of ${Math.round(LIMITS.tileCheckRadius * 200)}% of the side`,
    );
  }
  const offsetX = ((left + right + 1) / 2 - size / 2) / size;
  const offsetY = ((top + bottom + 1) / 2 - size / 2) / size;
  if (
    Math.abs(offsetX) > LIMITS.tileCentreTolerance ||
    Math.abs(offsetY) > LIMITS.tileCentreTolerance
  ) {
    errors.push(
      `the logo is ${Math.round(offsetX * 100)}%, ${Math.round(offsetY * 100)}% off the centre`,
    );
  }
  return errors;
}

async function assertTileFits(tile: Buffer, background: string): Promise<void> {
  const errors = await checkTileFit(tile, background);
  if (errors.length > 0) {
    throw new Error(
      `The tile does not fit its circle: ${errors.join('; ')}. Change its crop or padding.`,
    );
  }
}

export async function contentBox(image: Buffer): Promise<TrimInfo> {
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const pixel = (x: number, y: number): number[] => {
    const offset = (y * width + x) * 4;
    return [0, 1, 2, 3].map((channel) => data[offset + channel] ?? 0);
  };
  const corners = [
    pixel(0, 0),
    pixel(width - 1, 0),
    pixel(0, height - 1),
    pixel(width - 1, height - 1),
  ];
  const transparent = corners.some(([, , , alpha = 0]) => alpha < 16);
  const [red = 0, green = 0, blue = 0] = corners[0] ?? [];
  const isBackground = ([r = 0, g = 0, b = 0, a = 0]: number[]): boolean =>
    transparent
      ? a < 16
      : Math.abs(r - red) + Math.abs(g - green) + Math.abs(b - blue) < 30;

  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isBackground(pixel(x, y))) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) {
    return {
      left: 0,
      top: 0,
      width,
      height,
      renderedWidth: width,
      renderedHeight: height,
    };
  }
  return {
    left,
    top,
    width: right - left + 1,
    height: bottom - top + 1,
    renderedWidth: width,
    renderedHeight: height,
  };
}

async function measureSvg(svg: string): Promise<TrimInfo> {
  const rendered = await sharp(Buffer.from(svg, 'utf8'))
    .resize(800, 800, { fit: 'inside' })
    .png()
    .toBuffer();
  return contentBox(rendered);
}

async function trimSvg(
  svg: string,
  width: number,
  height: number,
): Promise<string> {
  const trim = await measureSvg(svg);
  const root = svgRoot(svg);
  const [minX, minY, boxWidth, boxHeight] = readViewBox(root[0], width, height);
  const scaleX = boxWidth / trim.renderedWidth;
  const scaleY = boxHeight / trim.renderedHeight;
  const box = [
    minX + trim.left * scaleX,
    minY + trim.top * scaleY,
    trim.width * scaleX,
    trim.height * scaleY,
  ].map(round);
  const element = svg.slice(root.index);
  const nested = replaceRoot(
    element,
    svgRoot(element),
    `x="0" y="0" width="${box[2]}" height="${box[3]}" viewBox="${box.join(' ')}" preserveAspectRatio="xMidYMid meet" overflow="hidden"`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${box[2]}" height="${box[3]}" viewBox="0 0 ${box[2]} ${box[3]}">${nested}</svg>`;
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
    `x="0" y="0" width="${outerWidth}" height="${outerHeight}" viewBox="${box.join(' ')}" preserveAspectRatio="xMidYMid meet" overflow="hidden"`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${outerWidth}" height="${outerHeight}" viewBox="0 0 ${outerWidth} ${outerHeight}">${nested}</svg>`;
}

async function normaliseSvg(
  input: Buffer,
  shape: Shape,
  options: SquareOptions,
  crop: CropBox | undefined,
  recolour: Recolour[] | undefined,
): Promise<NormalisedFile> {
  const original = input.toString('utf8');
  const unsafeInOriginal = findUnsafeSvgContent(original);
  if (unsafeInOriginal) {
    throw new Error(`The SVG contains ${unsafeInOriginal}.`);
  }

  const { data: optimisedSvg } = optimize(original, {
    multipass: true,
    plugins: ['preset-default', 'removeScripts'],
  });
  const optimised = recolour?.length
    ? recolourSvg(optimisedSvg, recolour)
    : optimisedSvg;

  const unsafe = findUnsafeSvgContent(optimised);
  if (unsafe) {
    throw new Error(`The SVG contains ${unsafe}.`);
  }

  const size = await sharp(Buffer.from(optimised, 'utf8')).metadata();
  if ((size.width ?? 0) < 1 || (size.height ?? 0) < 1) {
    throw new Error('The SVG has no size and no view box.');
  }
  const croppedSvg = crop
    ? cropSvg(optimised, size.width ?? 0, size.height ?? 0, crop)
    : optimised;
  const croppedSize = crop
    ? await sharp(Buffer.from(croppedSvg, 'utf8')).metadata()
    : size;
  const cropped = options.background
    ? await trimSvg(croppedSvg, croppedSize.width ?? 0, croppedSize.height ?? 0)
    : croppedSvg;
  const metadata = options.background
    ? await sharp(Buffer.from(cropped, 'utf8')).metadata()
    : croppedSize;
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

  const padding =
    options.background && options.padding === undefined
      ? (1 -
          (await markShare(
            await sharp(Buffer.from(croppedSvg, 'utf8'), {
              limitInputPixels: false,
            })
              .resize(400, 400, { fit: 'inside' })
              .png()
              .toBuffer(),
          ))) /
        2
      : options.padding;
  const { svg, side } = squareSvg(cropped, width, height, {
    ...options,
    padding,
  });
  const data = Buffer.from(svg, 'utf8');
  if (data.length > LIMITS.logoBytes) {
    throw new Error(
      `The optimised SVG has ${data.length} bytes, more than the limit of ${LIMITS.logoBytes}.`,
    );
  }
  if (options.background) {
    await assertTileFits(data, options.background);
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
  { background, padding: tilePadding }: SquareOptions = {},
): SquaredSvg {
  const root = svgRoot(svg);
  const [minX, minY, boxWidth, boxHeight] = readViewBox(root[0], width, height);
  const padding = background
    ? (tilePadding ?? (1 - LIMITS.tileMaxShare) / 2)
    : LIMITS.logoPadding;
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

  if (shape === 'square') {
    return encodeWebp(
      sharp(await framePortrait(input, withoutBackground)),
      PHOTO_ATTEMPTS,
      LIMITS.photoBytes,
      `The photo stays above ${LIMITS.photoBytes} bytes even at the lowest quality.`,
    );
  }

  const resized = sharp(input)
    .rotate()
    .resize(LIMITS.photoSide, LIMITS.photoSide, {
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

async function readAlpha(image: Buffer): Promise<AlphaMask> {
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    alpha: new Uint8Array(data),
  };
}

export async function framePortrait(
  input: Buffer,
  withoutBackground: boolean,
  detect: (image: Buffer) => Promise<Face[]> = detectFaces,
): Promise<Buffer> {
  const work = await sharp(input)
    .rotate()
    .resize(LIMITS.portraitWorkSide, LIMITS.portraitWorkSide, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  const face = mainFace(await detect(work));
  if (!face) {
    throw new Error(
      'No face was found in the photo; use another photo or crop it by hand.',
    );
  }

  const cut = withoutBackground
    ? await removeBackground(work)
    : await sharp(work).ensureAlpha().png().toBuffer();
  const mask = withoutBackground ? await readAlpha(cut) : undefined;
  const { width, height } = await sharp(cut).metadata();
  const subject = subjectOf(face, height ?? 0, mask);
  const frame = portraitFrame(face, subject);
  const problems = framingProblems(face, frame, subject, mask);
  if (problems.length > 0) {
    throw new Error(
      `The portrait cannot be framed: ${problems.join(', ')}; use another photo or crop it by hand.`,
    );
  }

  const left = Math.round(frame.left);
  const top = Math.round(frame.top);
  const side = Math.round(frame.side);
  const output =
    side < LIMITS.portraitSmallSide
      ? Math.min(
          LIMITS.portraitSmallSide,
          Math.round(side * LIMITS.portraitMaxEnlargement),
        )
      : Math.min(LIMITS.photoSide, side);
  if (output < LIMITS.photoMinSide) {
    throw new Error(
      `The face is too small in the photo: the portrait would be ${output} px, less than ${LIMITS.photoMinSide} px.`,
    );
  }
  const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
  const padLeft = Math.max(0, -left);
  const padTop = Math.max(0, -top);
  const padded = await sharp(cut)
    .extend({
      left: padLeft,
      top: padTop,
      right: Math.max(0, left + side - (width ?? 0)),
      bottom: Math.max(0, top + side - (height ?? 0)),
      background: transparent,
    })
    .png()
    .toBuffer();
  return sharp(padded)
    .extract({
      left: left + padLeft,
      top: top + padTop,
      width: side,
      height: side,
    })
    .resize(output, output, { kernel: 'lanczos3' })
    .png()
    .toBuffer();
}

async function trimRaster(source: Buffer): Promise<Buffer> {
  const oriented = await sharp(source).rotate().png().toBuffer();
  const box = await contentBox(oriented);
  return sharp(oriented)
    .extract({
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
    })
    .png()
    .toBuffer();
}

async function normaliseLogo(
  source: Buffer,
  { background, padding }: SquareOptions,
): Promise<NormalisedFile> {
  const input = background ? await trimRaster(source) : source;
  const share = background ? await markShare(source) : 0;
  const size = await orientedSize(input);
  if (Math.max(size.width, size.height) < LIMITS.logoMinSide) {
    throw new Error(
      `The image is ${size.width}x${size.height}; its longer side has to be at least ${LIMITS.logoMinSide} px.`,
    );
  }

  const content = background
    ? padding === undefined
      ? share
      : 1 - 2 * padding
    : 1 - 2 * LIMITS.logoPadding;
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
  if (background) {
    await assertTileFits(await tile.clone().png().toBuffer(), background);
  }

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
