export type AssetMime = 'image/svg+xml' | 'image/webp';

export type Asset = {
  id: string;
  file: string;
  mime: AssetMime;
  width: number;
  height: number;
  bytes: number;
  name: string;
  source: string;
  author?: string;
  licence: string;
  refs?: Record<string, string>;
  background?: string;
  whiteBackground?: boolean;
  added: string;
};

export type ManifestFile = {
  kind: string;
  assets: Asset[];
};

export type KindSummary = {
  description: string;
  file: string;
  count: number;
};

export type LicenceSummary = {
  name: string;
  url?: string;
  attribution: boolean;
};

export type ManifestIndex = {
  baseUrl: string;
  commit: string;
  kinds: Record<string, KindSummary>;
  licences: Record<string, LicenceSummary>;
};
