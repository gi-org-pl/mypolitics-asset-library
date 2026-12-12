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

export function withPreview(body: string, table: string): string {
  const section = `${PREVIEW_START}\n${table}\n${PREVIEW_END}`;
  const start = body.indexOf(PREVIEW_START);
  const end = body.indexOf(PREVIEW_END);
  if (start !== -1 && end > start) {
    return (
      body.slice(0, start) + section + body.slice(end + PREVIEW_END.length)
    );
  }
  return `${body.trimEnd()}\n\n## Preview\n\n${section}\n`;
}
