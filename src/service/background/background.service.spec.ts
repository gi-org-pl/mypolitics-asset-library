import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { foregroundShare } from './background.service.ts';

describe('foregroundShare', () => {
  it('counts the pixels that are at least half opaque', () => {
    assert.equal(foregroundShare(Buffer.from([0, 127, 128, 255])), 0.5);
    assert.equal(foregroundShare(Buffer.alloc(0)), 0);
  });
});
