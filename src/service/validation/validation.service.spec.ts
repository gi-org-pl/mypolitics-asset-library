import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { KINDS } from '../../config/kinds.ts';
import type { Asset, ManifestFile } from '../../types/asset.ts';
import {
  serialiseManifest,
  type ManifestText,
} from '../manifest/manifest.service.ts';
import {
  validateAsset,
  validateManifestTexts,
  validateWorkflowOptions,
} from './validation.service.ts';

function asset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'flag-eu',
    file: 'assets/library/flag-eu.0123abcd.svg',
    mime: 'image/svg+xml',
    width: 540,
    height: 540,
    bytes: 1200,
    name: 'Flag of the European Union',
    source: 'https://commons.wikimedia.org/wiki/File:Flag_of_Europe.svg',
    licence: 'public-domain',
    added: '2026-12-12',
    ...overrides,
  };
}

function texts(manifests: Partial<Record<string, Asset[]>>): ManifestText[] {
  return Object.keys(KINDS).map((kind) => ({
    kind,
    text: serialiseManifest({ kind, assets: manifests[kind] ?? [] }),
  }));
}

describe('validateManifestTexts', () => {
  it('accepts the empty manifests and a valid asset', () => {
    const { errors, manifests } = validateManifestTexts(
      texts({ flag: [asset()] }),
    );

    assert.deepEqual(errors, []);
    assert.equal(manifests.length, Object.keys(KINDS).length);
  });

  it('reports a missing kind file and an unknown one', () => {
    const files = texts({}).filter(({ kind }) => kind !== 'party');
    files.push({
      kind: 'unknown',
      text: serialiseManifest({ kind: 'unknown', assets: [] }),
    });

    const { errors } = validateManifestTexts(files);

    assert.ok(
      errors.some((error) => error.includes('manifest/party.json is missing')),
    );
    assert.ok(
      errors.some((error) => error.includes('"unknown" is not a kind')),
    );
  });

  it('reports unsorted and repeated ids', () => {
    const { errors } = validateManifestTexts(
      texts({
        flag: [
          asset({ id: 'flag-pl', file: 'assets/library/flag-pl.0123abcd.svg' }),
          asset(),
          asset(),
        ],
      }),
    );

    assert.ok(errors.some((error) => error.includes('sorted by id')));
  });

  it('reports a file that is not in the canonical form', () => {
    const manifest: ManifestFile = { kind: 'flag', assets: [] };
    const files = texts({}).map((file) =>
      file.kind === 'flag'
        ? { kind: 'flag', text: JSON.stringify(manifest) }
        : file,
    );

    const { errors } = validateManifestTexts(files);

    assert.ok(errors.some((error) => error.includes('canonical form')));
  });

  it('reports schema errors', () => {
    const files = texts({}).map((file) =>
      file.kind === 'flag'
        ? {
            kind: 'flag',
            text: serialiseManifest({
              kind: 'flag',
              assets: [{ ...asset(), extra: true } as Asset],
            }),
          }
        : file,
    );

    const { errors } = validateManifestTexts(files);

    assert.ok(errors.some((error) => error.includes('additional properties')));
  });
});

describe('validateAsset', () => {
  it('requires the kind as the first word of the id', () => {
    const errors = validateAsset(asset(), 'party');

    assert.ok(
      errors.some((error) => error.includes('has to start with "party-"')),
    );
  });

  it('requires the file key to match the id, the hash and the type', () => {
    const errors = validateAsset(
      asset({ file: 'assets/library/flag-pl.0123abcd.webp' }),
      'flag',
    );

    assert.equal(errors.length, 1);
    assert.match(errors[0] ?? '', /assets\/library\/flag-eu\.<8 hex/);
  });

  it('requires an author for licences with attribution', () => {
    assert.ok(
      validateAsset(asset({ licence: 'CC-BY-SA-4.0' }), 'flag').some((error) =>
        error.includes('requires the author'),
      ),
    );
    assert.deepEqual(
      validateAsset(
        asset({ licence: 'CC-BY-SA-4.0', author: 'Someone' }),
        'flag',
      ),
      [],
    );
  });

  it('accepts the official licence for party logos but not for photos', () => {
    assert.deepEqual(
      validateAsset(
        asset({
          id: 'party-example',
          file: 'assets/library/party-example.0123abcd.svg',
          licence: 'official',
          background: '#870f57',
        }),
        'party',
      ),
      [],
    );
    const errors = validateAsset(
      asset({
        id: 'person-jan-kowalski',
        file: 'assets/library/person-jan-kowalski.0123abcd.webp',
        mime: 'image/webp',
        width: 512,
        height: 512,
        licence: 'official',
      }),
      'person',
    );

    assert.deepEqual(errors, [
      'person-jan-kowalski: the licence official is only for flag, organisation, other, party, symbol assets.',
    ]);
  });

  it('requires a photo to be a WebP file', () => {
    const errors = validateAsset(
      asset({
        id: 'person-jan-kowalski',
        file: 'assets/library/person-jan-kowalski.0123abcd.svg',
      }),
      'person',
    );

    assert.ok(errors.some((error) => error.includes('WebP')));
  });

  it('accepts assets that are not square', () => {
    assert.deepEqual(validateAsset(asset({ width: 810 }), 'flag'), []);
  });

  it('requires a background for party logos, and a square with it', () => {
    const party = asset({
      id: 'party-example',
      file: 'assets/library/party-example.0123abcd.svg',
    });

    assert.deepEqual(validateAsset(party, 'party'), [
      'party-example: a party logo is a square on a background colour; set its background.',
    ]);
    assert.deepEqual(
      validateAsset({ ...party, background: '#870f57', width: 600 }, 'party'),
      ['party-example: a logo on a background is square.'],
    );
  });

  it('refuses a party logo on white unless it is the marked exception', () => {
    const party = asset({
      id: 'party-example',
      file: 'assets/library/party-example.0123abcd.svg',
      background: '#ffffff',
    });

    assert.equal(validateAsset(party, 'party').length, 1);
    assert.deepEqual(
      validateAsset({ ...party, whiteBackground: true }, 'party'),
      [],
    );
  });

  it('keeps the sejm licence for photos of people', () => {
    assert.deepEqual(
      validateAsset(
        asset({ licence: 'sejm', author: 'Kancelaria Sejmu' }),
        'flag',
      ),
      ['flag-eu: the licence sejm is only for person assets.'],
    );
  });

  it('accepts references to other systems', () => {
    assert.deepEqual(
      validateAsset(asset({ refs: { sejm: '10/123' } }), 'flag'),
      [],
    );
  });
});

describe('validateWorkflowOptions', () => {
  it('matches the kinds and licences of the add-asset workflow', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/add-asset.yaml', import.meta.url),
      'utf8',
    );

    assert.deepEqual(validateWorkflowOptions(workflow), []);
  });

  it('reports options that differ', () => {
    const errors = validateWorkflowOptions(
      'on:\n  workflow_dispatch:\n    inputs:\n      kind:\n        options: [flag]\n',
    );

    assert.equal(errors.length, 4);
  });
});
