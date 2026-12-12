import sharp from 'sharp';
import { FILE_CACHE_CONTROL, PUBLIC_BASE_URL } from '../../config/library.ts';
import { fetchFile, type FetchedFile } from '../../infra/http/http.client.ts';
import type { Asset } from '../../types/asset.ts';
import {
  checkTileFit,
  contentHash,
  findUnsafeSvgContent,
  readImageInfo,
} from '../normalisation/normalisation.service.ts';

type Pixel = {
  red: number;
  green: number;
  blue: number;
  alpha: number;
};

function hexToRgb(hex: string): Pixel {
  return {
    red: parseInt(hex.slice(1, 3), 16),
    green: parseInt(hex.slice(3, 5), 16),
    blue: parseInt(hex.slice(5, 7), 16),
    alpha: 255,
  };
}

async function cornerColours(data: Buffer): Promise<Pixel[]> {
  const size = 64;
  const raw = await sharp(data)
    .resize(size, size, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer();
  return [
    [1, 1],
    [size - 2, 1],
    [1, size - 2],
    [size - 2, size - 2],
  ].map(([x = 0, y = 0]) => {
    const offset = (y * size + x) * 4;
    return {
      red: raw[offset] ?? 0,
      green: raw[offset + 1] ?? 0,
      blue: raw[offset + 2] ?? 0,
      alpha: raw[offset + 3] ?? 0,
    };
  });
}

export type FileFetcher = (url: string) => Promise<FetchedFile>;

const FORMATS: Record<Asset['mime'], string> = {
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
};

export function publicUrl(asset: Asset): string {
  return `${PUBLIC_BASE_URL}${asset.file}`;
}

export async function checkPublishedAsset(
  asset: Asset,
  fetcher: FileFetcher = fetchFile,
): Promise<string[]> {
  const url = publicUrl(asset);
  let fetched: FetchedFile;
  try {
    fetched = await fetcher(url);
  } catch (error) {
    return [`${asset.id}: ${url} cannot be read - ${(error as Error).message}`];
  }

  const errors: string[] = [];
  const prefix = `${asset.id}: ${url}`;
  const contentType = fetched.contentType?.split(';')[0]?.trim();
  if (contentType !== asset.mime) {
    errors.push(
      `${prefix} is served as ${contentType ?? 'nothing'}, not ${asset.mime}.`,
    );
  }
  if (fetched.cacheControl !== FILE_CACHE_CONTROL) {
    errors.push(
      `${prefix} is served with Cache-Control "${fetched.cacheControl ?? ''}", not "${FILE_CACHE_CONTROL}".`,
    );
  }
  if (fetched.data.length !== asset.bytes) {
    errors.push(
      `${prefix} has ${fetched.data.length} bytes, the manifest says ${asset.bytes}.`,
    );
  }

  const hash = asset.file.split('.').at(-2);
  if (contentHash(fetched.data) !== hash) {
    errors.push(`${prefix} does not match the hash in its name.`);
  }

  try {
    const info = await readImageInfo(fetched.data);
    if (info.format !== FORMATS[asset.mime]) {
      errors.push(
        `${prefix} is a ${info.format} image, not ${FORMATS[asset.mime]}.`,
      );
    }
    if (info.width !== asset.width || info.height !== asset.height) {
      errors.push(
        `${prefix} is ${info.width}x${info.height}, the manifest says ${asset.width}x${asset.height}.`,
      );
    }
  } catch (error) {
    errors.push(
      `${prefix} is not a readable image (${(error as Error).message}).`,
    );
  }

  if (asset.background) {
    try {
      const corners = await cornerColours(fetched.data);
      const expected = hexToRgb(asset.background);
      if (
        !corners.every(
          (pixel) =>
            pixel.alpha === 255 &&
            Math.abs(pixel.red - expected.red) <= 2 &&
            Math.abs(pixel.green - expected.green) <= 2 &&
            Math.abs(pixel.blue - expected.blue) <= 2,
        )
      ) {
        errors.push(
          `${prefix} does not fill its corners with ${asset.background}.`,
        );
      }
    } catch (error) {
      errors.push(
        `${prefix} could not be rendered (${(error as Error).message}).`,
      );
    }
  }

  if (asset.background) {
    try {
      errors.push(
        ...(await checkTileFit(fetched.data, asset.background)).map(
          (error) => `${prefix}: ${error}.`,
        ),
      );
    } catch (error) {
      errors.push(
        `${prefix} could not be checked (${(error as Error).message}).`,
      );
    }
  }

  if (asset.mime === 'image/svg+xml') {
    const unsafe = findUnsafeSvgContent(fetched.data.toString('utf8'));
    if (unsafe) {
      errors.push(`${prefix} contains ${unsafe}.`);
    }
  }

  return errors;
}
