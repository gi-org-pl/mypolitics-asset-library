import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAsset,
  parseRefs,
  validateRequest,
  type AssetRequest,
} from './asset-builder.service.ts';

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#c00"/></svg>',
);

function request(overrides: Partial<AssetRequest> = {}): AssetRequest {
  return {
    id: 'party-example',
    kind: 'party',
    fileUrl: 'https://example.com/logo.svg',
    source: 'https://example.com/',
    author: 'Example party',
    licence: 'official',
    name: 'Example party',
    refs: {},
    ...overrides,
  };
}

describe('parseRefs', () => {
  it('reads pairs separated by commas', () => {
    assert.deepEqual(parseRefs('sejm=10/123, wikidata=Q42'), {
      sejm: '10/123',
      wikidata: 'Q42',
    });
    assert.deepEqual(parseRefs(''), {});
  });

  it('refuses a pair without a system', () => {
    assert.throws(() => parseRefs('10/123'), /system=id/);
  });
});

describe('validateRequest', () => {
  it('reports every problem of a request', () => {
    const errors = validateRequest(
      request({
        id: 'flag-x',
        licence: 'unknown',
        name: '',
        fileUrl: 'http://example.com/a.svg',
        refs: { Sejm: '10 123' },
      }),
    );

    assert.equal(errors.length, 5);
  });
});

describe('buildAsset', () => {
  it('builds a square entry with its references', async () => {
    const { asset, kind, data } = await buildAsset(
      request({ refs: { wikidata: 'Q1' } }),
      '2026-12-12',
      async () => ({ data: SVG, contentType: null, cacheControl: null }),
    );

    assert.equal(kind, 'party');
    assert.match(
      asset.file,
      /^assets\/library\/party-example\.[0-9a-f]{8}\.svg$/,
    );
    assert.deepEqual([asset.width, asset.height], [68, 68]);
    assert.equal(asset.bytes, data.length);
    assert.deepEqual(asset.refs, { wikidata: 'Q1' });
    assert.equal(asset.added, '2026-12-12');
  });

  it('leaves out empty references and author', async () => {
    const { asset } = await buildAsset(
      request({ author: '' }),
      '2026-12-12',
      async () => ({ data: SVG, contentType: null, cacheControl: null }),
    );

    assert.equal('refs' in asset, false);
    assert.equal('author' in asset, false);
  });
});
