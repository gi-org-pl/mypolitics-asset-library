import { PREVIEW_BASE_URL } from '../../config/library.ts';
import type { Asset } from '../../types/asset.ts';

export const PREVIEW_START = '<!-- preview:start -->';

export const PREVIEW_END = '<!-- preview:end -->';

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

const SECTION = /^<!-- preview:start -->\r?$[\s\S]*?^<!-- preview:end -->\r?$/m;

export function withPreview(body: string, table: string): string {
  const section = `${PREVIEW_START}\n${table}\n${PREVIEW_END}`;
  if (SECTION.test(body)) {
    return body.replace(SECTION, () => section);
  }
  return `${body.trimEnd()}\n\n## Preview\n\n${section}\n`;
}
