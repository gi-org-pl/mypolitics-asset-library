export const PUBLIC_BASE_URL = 'https://assets.mypolitics.pl/';

export const PREVIEW_BASE_URL = 'https://files.mypolitics.pl/';

export const LIBRARY_PREFIX = 'assets/library/';

export const MANIFEST_PREFIX = 'assets/library/manifest/';

export const FILE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export const MANIFEST_CACHE_CONTROL = 'public, max-age=300';

export const LIMITS = {
  downloadBytes: 10 * 1024 * 1024,
  downloadTimeoutMs: 30_000,
  retries: 5,
  retryBaseDelayMs: 5_000,
  retryMaxDelayMs: 60_000,
  logoBytes: 200 * 1024,
  photoBytes: 100 * 1024,
  logoMaxSide: 512,
  logoPadding: 0.06,
  tileFitRadius: 0.4,
  tileMaxShare: 0.65,
  tileCheckRadius: 0.42,
  tileCentreTolerance: 0.03,
  photoSide: 512,
  photoMinSide: 100,
  portraitWorkSide: 1024,
  portraitSmallSide: 256,
  portraitMaxEnlargement: 1.5,
  logoMinSide: 64,
  idLength: 64,
} as const;
