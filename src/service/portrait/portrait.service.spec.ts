import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Face } from '../face/face.service.ts';
import {
  framingProblems,
  headTop,
  portraitFrame,
  type Mask,
} from './portrait.service.ts';

const FACE: Face = {
  score: 0.9,
  left: 150,
  top: 120,
  width: 100,
  height: 90,
  rightEye: { x: 175, y: 150 },
  leftEye: { x: 225, y: 150 },
};

function mask(width: number, height: number, from: number): Mask {
  const alpha = new Uint8Array(width * height);
  alpha.fill(255, from * width);
  return { width, height, alpha };
}

describe('portraitFrame', () => {
  it('puts the eyes at 40% and makes the face 45% of the side', () => {
    const frame = portraitFrame(FACE);

    assert.equal(frame.side, 200);
    assert.equal(frame.top, 150 - 0.4 * 200);
    assert.equal(frame.left, 200 - 100);
  });

  it('zooms out to keep the top of the head inside the frame', () => {
    const frame = portraitFrame(FACE, 20);

    assert.ok(frame.top <= 20 - 0.04 * frame.side + 1e-9);
    assert.ok(frame.side > 200);
  });
});

describe('headTop', () => {
  it('finds the first opaque row above the face', () => {
    assert.equal(headTop(FACE, mask(400, 400, 60)), 60);
  });
});

describe('framingProblems', () => {
  it('accepts a centred face with room above the head', () => {
    assert.deepEqual(
      framingProblems(FACE, portraitFrame(FACE, 60), mask(400, 400, 60)),
      [],
    );
  });

  it('refuses a head cut by the top of the photo', () => {
    assert.deepEqual(
      framingProblems(FACE, portraitFrame(FACE, 0), mask(400, 400, 0)),
      ['the head touches the top edge of the photo'],
    );
  });

  it('refuses a face off the centre', () => {
    const frame = { ...portraitFrame(FACE), left: 80 };

    assert.deepEqual(framingProblems(FACE, frame), [
      'the face is 10% off the centre',
    ]);
  });
});
