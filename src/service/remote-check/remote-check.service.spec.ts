import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FetchedFile } from '../../infra/http/http.client.ts';
import type { Asset } from '../../types/asset.ts';
import {
  contentHash,
  normalise,
} from '../normalisation/normalisation.service.ts';
import { checkPublishedAsset, publicUrl } from './remote-check.service.ts';

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20" fill="#039"/></svg>',
);

type PublishedFixture = {
  asset: Asset;
  served: FetchedFile;
};

async function published(): Promise<PublishedFixture> {
  const file = await normalise(SVG, {
    format: 'logo',
    shape: 'square',
    removeBackground: false,
  });
  const asset: Asset = {
    id: 'flag-test',
    file: `assets/library/flag-test.${contentHash(file.data)}.svg`,
    mime: 'image/svg+xml',
    width: file.width,
    height: file.height,
    bytes: file.data.length,
    name: 'Test',
    source: 'https://example.com/',
    licence: 'public-domain',
    added: '2026-12-12',
  };
  const served: FetchedFile = {
    data: file.data,
    contentType: 'image/svg+xml',
    cacheControl: 'public, max-age=31536000, immutable',
  };
  return { asset, served };
}

describe('checkPublishedAsset', () => {
  it('accepts a file served as the manifest describes it', async () => {
    const { asset, served } = await published();
    let requested = '';

    const errors = await checkPublishedAsset(asset, async (url) => {
      requested = url;
      return served;
    });

    assert.deepEqual(errors, []);
    assert.equal(requested, publicUrl(asset));
    assert.match(
      requested,
      /^https:\/\/assets\.mypolitics\.pl\/assets\/library\//,
    );
  });

  it('reports a wrong header, size and hash', async () => {
    const { asset, served } = await published();

    const errors = await checkPublishedAsset(
      {
        ...asset,
        bytes: asset.bytes + 1,
        file: 'assets/library/flag-test.00000000.svg',
      },
      async () => ({ ...served, cacheControl: 'public, max-age=86400' }),
    );

    assert.equal(errors.length, 3);
  });

  it('checks that a logo on a background fills its corners', async () => {
    const file = await normalise(SVG, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#003399',
    });
    const asset: Asset = {
      id: 'party-test',
      file: `assets/library/party-test.${contentHash(file.data)}.svg`,
      mime: 'image/svg+xml',
      width: file.width,
      height: file.height,
      bytes: file.data.length,
      name: 'Test',
      source: 'https://example.com/',
      licence: 'official',
      background: '#003399',
      added: '2026-12-12',
    };
    const served: FetchedFile = {
      data: file.data,
      contentType: 'image/svg+xml',
      cacheControl: 'public, max-age=31536000, immutable',
    };

    assert.deepEqual(await checkPublishedAsset(asset, async () => served), []);
    assert.equal(
      (
        await checkPublishedAsset(
          { ...asset, background: '#ffffff' },
          async () => served,
        )
      ).length,
      1,
    );
  });

  it('reports a file that cannot be read', async () => {
    const { asset } = await published();

    const errors = await checkPublishedAsset(asset, async () => {
      throw new Error('404');
    });

    assert.equal(errors.length, 1);
    assert.match(errors[0] ?? '', /cannot be read/);
  });
});
