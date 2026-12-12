import type { Face } from '../face/face.service.ts';

export const PORTRAIT = {
  eyeLine: 0.4,
  faceHeight: 0.45,
  headroom: 0.04,
  maxCentreOffset: 0.05,
} as const;

export type Frame = {
  left: number;
  top: number;
  side: number;
};

export type Mask = {
  width: number;
  height: number;
  alpha: Uint8Array;
};

const OPAQUE = 128;

export function eyeLevel(face: Face): number {
  return (face.rightEye.y + face.leftEye.y) / 2;
}

export function faceCentre(face: Face): number {
  return face.left + face.width / 2;
}

function faceColumns(face: Face, mask: Mask): [number, number] {
  const from = Math.max(0, Math.floor(face.left));
  const to = Math.min(mask.width, Math.ceil(face.left + face.width));
  return [from, to];
}

export function headTop(face: Face, mask: Mask): number | undefined {
  const [from, to] = faceColumns(face, mask);
  for (let y = 0; y < mask.height; y++) {
    for (let x = from; x < to; x++) {
      if ((mask.alpha[y * mask.width + x] ?? 0) >= OPAQUE) {
        return y;
      }
    }
  }
  return undefined;
}

export function portraitFrame(face: Face, top?: number): Frame {
  const eyes = eyeLevel(face);
  const byFace = face.height / PORTRAIT.faceHeight;
  const byHead =
    top === undefined
      ? 0
      : (eyes - top) / (PORTRAIT.eyeLine - PORTRAIT.headroom);
  const side = Math.max(byFace, byHead);
  return {
    left: faceCentre(face) - side / 2,
    top: eyes - PORTRAIT.eyeLine * side,
    side,
  };
}

export function framingProblems(
  face: Face,
  frame: Frame,
  mask?: Mask,
): string[] {
  const problems: string[] = [];
  const offset = (faceCentre(face) - frame.left) / frame.side - 0.5;
  if (Math.abs(offset) > PORTRAIT.maxCentreOffset) {
    problems.push(
      `the face is ${Math.round(Math.abs(offset) * 100)}% off the centre`,
    );
  }
  if (mask) {
    const [from, to] = faceColumns(face, mask);
    for (let x = from; x < to; x++) {
      if ((mask.alpha[x] ?? 0) >= OPAQUE) {
        problems.push('the head touches the top edge of the photo');
        break;
      }
    }
  }
  return problems;
}
