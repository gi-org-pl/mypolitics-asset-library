import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Face } from '../face/face.service.ts';
import {
  bodyBottom,
  framingProblems,
  headTop,
  portraitFrame,
  subjectOf,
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

function mask(width: number, height: number, from: number, to = height): Mask {
  const alpha = new Uint8Array(width * height);
  alpha.fill(255, from * width, to * width);
  return { width, height, alpha };
}

describe('portraitFrame', () => {
  it('puts the eyes at 40% and makes the face 45% of the side', () => {
    const frame = portraitFrame(FACE, { headTop: 100, bottom: 400 });

    assert.equal(frame.side, 200);
    assert.equal(frame.top, 150 - 0.4 * 200);
    assert.equal(frame.left, 200 - 100);
  });

  it('zooms out to keep the top of the head inside the frame', () => {
    const frame = portraitFrame(FACE, { headTop: 20, bottom: 1000 });

    assert.ok(frame.top <= 20 - 0.04 * frame.side + 1e-9);
    assert.ok(frame.side > 200);
  });

  it('zooms in on a tight photo so the body reaches the bottom', () => {
    const frame = portraitFrame(FACE, { headTop: 100, bottom: 250 });

    assert.equal(frame.top + frame.side, 250);
    assert.ok(Math.abs(frame.side - 150 / 0.96) < 1e-9);
    assert.ok(frame.top <= 100 - 0.04 * frame.side + 1e-9);
  });

  it('keeps the face at most 65% of the side', () => {
    const frame = portraitFrame(FACE, { headTop: 110, bottom: 215 });

    assert.ok(Math.abs(frame.side - 90 / 0.65) < 1e-9);
    assert.equal(frame.top + frame.side, 215);
  });
});

describe('subjectOf', () => {
  it('reads the top of the head and the bottom of the body from the mask', () => {
    assert.deepEqual(subjectOf(FACE, 400, mask(400, 400, 60, 380)), {
      headTop: 60,
      bottom: 380,
    });
    assert.equal(headTop(FACE, mask(400, 400, 60)), 60);
    assert.equal(bodyBottom(mask(400, 400, 60)), 400);
  });

  it('estimates the head and takes the whole photo without a mask', () => {
    assert.deepEqual(subjectOf(FACE, 400), { headTop: 97.5, bottom: 400 });
  });
});

describe('framingProblems', () => {
  const subject = { headTop: 60, bottom: 400 };

  it('accepts a centred face with room above the head', () => {
    assert.deepEqual(
      framingProblems(
        FACE,
        portraitFrame(FACE, subject),
        subject,
        mask(400, 400, 60),
      ),
      [],
    );
  });

  it('refuses a head cut by the top of the photo', () => {
    const cut = { headTop: 0, bottom: 400 };

    assert.deepEqual(
      framingProblems(FACE, portraitFrame(FACE, cut), cut, mask(400, 400, 0)),
      ['the head touches the top edge of the photo'],
    );
  });

  it('refuses a face off the centre', () => {
    const frame = { ...portraitFrame(FACE, subject), left: 50 };

    assert.deepEqual(framingProblems(FACE, frame, subject), [
      'the face is 10% off the centre',
    ]);
  });

  it('refuses a bust that floats above the bottom of the square', () => {
    const frame = { left: 0, top: 40, side: 400 };

    assert.deepEqual(framingProblems(FACE, frame, subject), [
      'the body ends above the bottom of the square',
    ]);
  });
});
