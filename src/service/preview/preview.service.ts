import { PREVIEW_BASE_URL } from '../../config/library.ts';
import type { Asset } from '../../types/asset.ts';

export const PREVIEW_START = '<!-- preview:start -->';

export const PREVIEW_END = '<!-- preview:end -->';

export const DESCRIPTION_MAX_LENGTH = 65_536;

const DESCRIPTION_MARGIN = 1_024;

function cell(text: string): string {
  return text.replace(/\|/g, '\|').replace(/\r?\n/g, ' ');
}

export function previewTable(assets: Asset[]): string {
  if (assets.length === 0) {
    return 'This pull request adds or changes no asset.';
  }
  return [
    '| Preview | Id | Name | Size | Licence | Source |',
    '| --- | --- | --- | --- | --- | --- |',
    ...assets.map(
      (asset) =>
        `| <img src="${PREVIEW_BASE_URL}${asset.file}" width="96"> | \`${asset.id}\` | ${cell(asset.name)} | ${asset.width}x${asset.height} | ${cell(asset.licence)}${asset.author ? `, ${cell(asset.author)}` : ''} | [source](${asset.source}) |`,
    ),
  ].join('\n');
}

export function previewGallery(
  assets: Asset[],
  summaryUrl: string,
  maxLength: number,
): string {
  const intro = `${assets.length} assets, too many for a table here. The table with the id, name, size, licence, author and source of each is in [the summary of this check](${summaryUrl}); the pictures are in the order of the table.`;
  const images = assets.map(
    (asset) => `<img src="${PREVIEW_BASE_URL}${asset.file}" width="64">`,
  );
  let shown = images.length;
  const render = (count: number) => {
    const rest = assets.length - count;
    return [
      intro,
      '',
      images.slice(0, count).join(''),
      ...(rest > 0 ? ['', `And ${rest} more, shown in the summary only.`] : []),
    ].join('\n');
  };
  while (shown > 0 && render(shown).length > maxLength) {
    shown--;
  }
  return render(shown);
}

const SECTION = /^<!-- preview:start -->\r?$[\s\S]*?^<!-- preview:end -->\r?$/m;

export function withPreview(body: string, table: string): string {
  const section = `${PREVIEW_START}\n${table}\n${PREVIEW_END}`;
  if (SECTION.test(body)) {
    return body.replace(SECTION, () => section);
  }
  return `${body.trimEnd()}\n\n## Preview\n\n${section}\n`;
}

export function previewDescription(
  body: string,
  assets: Asset[],
  summaryUrl: string,
): string {
  const full = withPreview(body, previewTable(assets));
  if (full.length <= DESCRIPTION_MAX_LENGTH - DESCRIPTION_MARGIN) {
    return full;
  }
  const rest = withPreview(body, '').length + DESCRIPTION_MARGIN;
  return withPreview(
    body,
    previewGallery(assets, summaryUrl, DESCRIPTION_MAX_LENGTH - rest),
  );
}
