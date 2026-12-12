import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchWithRetry, retryDelay } from './http.client.ts';

describe('retryDelay', () => {
  it('doubles from five seconds and follows Retry-After, up to a minute', () => {
    assert.equal(retryDelay(null, 0), 5_000);
    assert.equal(retryDelay(null, 2), 20_000);
    assert.equal(retryDelay('30', 0), 30_000);
    assert.equal(retryDelay('600', 0), 60_000);
  });
});

describe('fetchWithRetry', () => {
  it('waits and tries again while the server rate-limits', async () => {
    const statuses = [429, 503, 200];
    const waits: number[] = [];

    const response = await fetchWithRetry(
      new URL('https://example.com/a.svg'),
      async () => new Response('x', { status: statuses.shift() ?? 200 }),
      async (milliseconds) => {
        waits.push(milliseconds);
      },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(waits, [5_000, 10_000]);
  });

  it('gives up after the last retry', async () => {
    let calls = 0;

    const response = await fetchWithRetry(
      new URL('https://example.com/a.svg'),
      async () => {
        calls++;
        return new Response('x', { status: 429 });
      },
      async () => {},
    );

    assert.equal(response.status, 429);
    assert.equal(calls, 6);
  });

  it('does not retry other errors', async () => {
    let calls = 0;

    await fetchWithRetry(
      new URL('https://example.com/a.svg'),
      async () => {
        calls++;
        return new Response('x', { status: 404 });
      },
      async () => {},
    );

    assert.equal(calls, 1);
  });
});
