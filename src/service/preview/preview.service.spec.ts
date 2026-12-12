import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Asset } from '../../types/asset.ts';
import {
  DESCRIPTION_MAX_LENGTH,
  PREVIEW_END,
  PREVIEW_START,
  previewDescription,
  previewGallery,
  previewTable,
  withPreview,
} from './preview.service.ts';

const ASSET: Asset = {
  id: 'party-example',
  file: 'assets/library/party-example.0123abcd.svg',
  mime: 'image/svg+xml',
  width: 100,
  height: 100,
  bytes: 10,
  name: 'Example | party',
  source: 'https://example.com/',
  author: 'Example party',
  licence: 'official',
  added: '2026-12-12',
};

describe('previewTable', () => {
  it('shows every asset as an image from files.mypolitics.pl', () => {
    const table = previewTable([ASSET]);

    assert.match(
      table,
      /<img src="https:\/\/files\.mypolitics\.pl\/assets\/library\/party-example\.0123abcd\.svg" width="96">/,
    );
    assert.match(table, /Example \\| party/);
    assert.match(table, /official, Example party/);
  });

  it('says when there is nothing to show', () => {
    assert.equal(
      previewTable([]),
      'This pull request adds or changes no asset.',
    );
  });
});

describe('withPreview', () => {
  it('replaces the section between the markers', () => {
    const body = `Intro\n${PREVIEW_START}\nold\n${PREVIEW_END}\nOutro`;

    assert.equal(
      withPreview(body, 'new'),
      `Intro\n${PREVIEW_START}\nnew\n${PREVIEW_END}\nOutro`,
    );
  });

  it('uses only markers that stand on their own lines', () => {
    const body = `Markers \`${PREVIEW_START}\` and \`${PREVIEW_END}\`.
${PREVIEW_START}
old
${PREVIEW_END}
`;

    assert.equal(
      withPreview(body, 'new'),
      `Markers \`${PREVIEW_START}\` and \`${PREVIEW_END}\`.
${PREVIEW_START}
new
${PREVIEW_END}
`,
    );
  });

  it('appends a section when the markers are missing', () => {
    assert.equal(
      withPreview('Intro\n', 'new'),
      `Intro\n\n## Preview\n\n${PREVIEW_START}\nnew\n${PREVIEW_END}\n`,
    );
  });
});

function many(count: number): Asset[] {
  return Array.from({ length: count }, (_, index) => ({
    ...ASSET,
    id: `person-example-${index}`,
    file: `assets/library/person-example-${index}.0123abcd.webp`,
    source: `https://commons.wikimedia.org/wiki/File:Example_person_${index}.jpg`,
    author: 'An author with a rather long name',
  }));
}

const SUMMARY = 'https://github.com/example/actions/runs/1';

describe('previewDescription', () => {
  it('keeps the table when it fits', () => {
    const body = previewDescription('Intro', [ASSET], SUMMARY);

    assert.match(body, /\| Preview \| Id \|/);
  });

  it('shows a gallery that links to the summary when the table does not fit', () => {
    const body = previewDescription('Intro', many(460), SUMMARY);

    assert.ok(body.length <= DESCRIPTION_MAX_LENGTH);
    assert.doesNotMatch(body, /\| Preview \| Id \|/);
    assert.match(body, /460 assets, too many for a table here/);
    assert.ok(body.includes(`(${SUMMARY})`));
    assert.ok(body.includes('person-example-459.0123abcd.webp'));
  });
});

describe('previewGallery', () => {
  it('leaves out the pictures that do not fit and says how many', () => {
    const gallery = previewGallery(many(100), SUMMARY, 2_000);

    assert.ok(gallery.length <= 2_000);
    assert.match(gallery, /And \d+ more, shown in the summary only\./);
  });
});
