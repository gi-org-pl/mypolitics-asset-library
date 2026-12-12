import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Asset } from '../../types/asset.ts';
import { buildIndex, sameAsset, upsertAsset } from './manifest.service.ts';

function asset(id: string, overrides: Partial<Asset> = {}): Asset {
  return {
    id,
    file: `assets/library/${id}.0123abcd.svg`,
    mime: 'image/svg+xml',
    width: 10,
    height: 10,
    bytes: 100,
    name: { pl: id },
    source: 'https://example.com/',
    licence: 'public-domain',
    added: '2026-12-12',
    ...overrides,
  };
}

describe('upsertAsset', () => {
  it('adds an asset in the order of ids', () => {
    const { manifest, previous } = upsertAsset(
      { kind: 'flag', assets: [asset('flag-de'), asset('flag-pl')] },
      asset('flag-eu'),
    );

    assert.deepEqual(
      manifest.assets.map(({ id }) => id),
      ['flag-de', 'flag-eu', 'flag-pl'],
    );
    assert.equal(previous, undefined);
  });

  it('replaces an asset with the same id and returns the old one', () => {
    const old = asset('flag-eu');
    const { manifest, previous } = upsertAsset(
      { kind: 'flag', assets: [old] },
      asset('flag-eu', { file: 'assets/library/flag-eu.89abcdef.svg' }),
    );

    assert.equal(manifest.assets.length, 1);
    assert.equal(manifest.assets[0]?.file, 'assets/library/flag-eu.89abcdef.svg');
    assert.equal(previous, old);
  });
});

describe('sameAsset', () => {
  it('ignores the date and the order of keys', () => {
    const a = asset('flag-eu');
    const { id, ...rest } = asset('flag-eu', { added: '2027-01-01' });

    assert.ok(sameAsset(a, { ...rest, id }));
    assert.ok(!sameAsset(a, asset('flag-eu', { licence: 'CC0-1.0' })));
  });
});

describe('buildIndex', () => {
  it('lists every kind with its file and count, and the licences', () => {
    const index = buildIndex(
      [
        { kind: 'flag', assets: [asset('flag-eu')] },
        { kind: 'party', assets: [] },
      ],
      'abc',
    );

    assert.equal(index.baseUrl, 'https://assets.mypolitics.pl/');
    assert.equal(index.commit, 'abc');
    assert.deepEqual(index.kinds.flag, {
      description: 'Flag of a country, a region or an international organisation',
      file: 'assets/library/manifest/flag.json',
      count: 1,
    });
    assert.equal(index.kinds.party?.count, 0);
    assert.equal(index.licences['CC-BY-SA-4.0']?.attribution, true);
  });
});
