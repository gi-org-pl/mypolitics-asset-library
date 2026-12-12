import { LIMITS } from '../../config/library.ts';

export const USER_AGENT =
  'mypolitics-asset-library (https://github.com/gi-org-pl/mypolitics-asset-library)';

export type FetchedFile = {
  data: Buffer;
  contentType: string | null;
  cacheControl: string | null;
};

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

  const response = await fetch(parsed, {
    redirect: 'follow',
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(LIMITS.downloadTimeoutMs),
  });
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
