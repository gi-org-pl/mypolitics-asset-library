import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Asset } from '../../types/asset.ts';
import {
  PREVIEW_END,
  PREVIEW_START,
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
