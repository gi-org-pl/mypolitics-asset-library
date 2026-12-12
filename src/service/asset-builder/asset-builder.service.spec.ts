import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAsset,
  parseCrop,
  parsePadding,
  parseRecolour,
  parseRefs,
  resolveRemoveBackground,
  resolveShape,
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
    shape: 'square',
    removeBackground: 'default',
    background: '#C00000',
    whiteBackground: '',
    padding: '',
    crop: '',
    recolour: '',
    knockout: '',
    refs: {},
    ...overrides,
  };
}

describe('parseCrop', () => {
  it('reads four fractions', () => {
    assert.deepEqual(parseCrop('0, 0.1, 0.5, 0.9'), {
      left: 0,
      top: 0.1,
      width: 0.5,
      height: 0.9,
    });
    assert.equal(parseCrop(''), undefined);
  });

  it('refuses a box outside the image', () => {
    assert.throws(() => parseCrop('0.5,0,0.6,1'), /left,top,width,height/);
    assert.throws(() => parseCrop('0,0,1'), /left,top,width,height/);
  });
});

describe('parseRecolour and parsePadding', () => {
  it('read colour pairs and a fraction', () => {
    assert.deepEqual(parseRecolour('#263778:#FFFFFF, *:#000000'), [
      { from: '#263778', to: '#ffffff' },
      { from: '*', to: '#000000' },
    ]);
    assert.deepEqual(parseRecolour(''), []);
    assert.equal(parsePadding('0.1'), 0.1);
    assert.equal(parsePadding(''), undefined);
    assert.throws(() => parsePadding('0.5'), /padding/);
  });
});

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
        shape: 'round',
        removeBackground: 'yes',
        background: 'red',
        crop: '0,0,2,1',
        padding: '0.9',
        recolour: 'red:blue',
      }),
    );

    assert.equal(errors.length, 11);
  });
});

describe('resolveShape and resolveRemoveBackground', () => {
  it('take the default of the kind unless a value is given', () => {
    assert.equal(
      resolveShape(request({ shape: 'default' }), 'flag'),
      'original',
    );
    assert.equal(resolveShape(request({ shape: '' }), 'person'), 'square');
    assert.equal(
      resolveShape(request({ shape: 'original' }), 'party'),
      'original',
    );
    assert.equal(resolveRemoveBackground(request(), 'person'), true);
    assert.equal(resolveRemoveBackground(request(), 'party'), false);
    assert.equal(
      resolveRemoveBackground(request({ removeBackground: 'false' }), 'person'),
      false,
    );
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
    assert.deepEqual([asset.width, asset.height], [80, 80]);
    assert.equal(asset.background, '#c00000');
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
