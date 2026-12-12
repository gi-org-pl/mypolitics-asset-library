import { LIMITS } from '../../config/library.ts';

export const USER_AGENT =
  'mypolitics-asset-library (https://github.com/gi-org-pl/mypolitics-asset-library)';

export type FetchedFile = {
  data: Buffer;
  contentType: string | null;
  cacheControl: string | null;
};

const RETRY_STATUSES = new Set([429, 503]);

export type Sleeper = (milliseconds: number) => Promise<void>;

export type Fetcher = (url: URL) => Promise<Response>;

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function retryDelay(retryAfter: string | null, attempt: number): number {
  const seconds = Number(retryAfter);
  const requested =
    Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
  return Math.min(
    LIMITS.retryMaxDelayMs,
    Math.max(requested, LIMITS.retryBaseDelayMs * 2 ** attempt),
  );
}

export async function fetchWithRetry(
  url: URL,
  fetcher: Fetcher = (target) =>
    fetch(target, {
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(LIMITS.downloadTimeoutMs),
    }),
  sleep: Sleeper = wait,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetcher(url);
    if (!RETRY_STATUSES.has(response.status) || attempt >= LIMITS.retries) {
      return response;
    }
    await response.body?.cancel();
    await sleep(retryDelay(response.headers.get('retry-after'), attempt));
  }
}

export async function fetchFile(
  url: string,
  maxBytes = LIMITS.downloadBytes,
): Promise<FetchedFile> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') {
    throw new Error(
      `Only https:// addresses are accepted, not ${parsed.protocol}.`,
    );
  }

  const response = await fetchWithRetry(parsed);
  if (!response.ok || !response.body) {
    throw new Error(
      `${url} answered ${response.status} ${response.statusText}.`,
    );
  }
  if (new URL(response.url).protocol !== 'https:') {
    throw new Error(`${url} redirected to a non-https address.`);
  }

  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxBytes) {
    throw new Error(
      `${url} has ${declared} bytes, more than the limit of ${maxBytes}.`,
    );
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error(`${url} is larger than the limit of ${maxBytes} bytes.`);
    }
    chunks.push(Buffer.from(chunk));
  }

  return {
    data: Buffer.concat(chunks),
    contentType: response.headers.get('content-type'),
    cacheControl: response.headers.get('cache-control'),
  };
}
