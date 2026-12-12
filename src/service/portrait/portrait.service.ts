import type { Face } from '../face/face.service.ts';

export const PORTRAIT = {
  eyeLine: 0.4,
  faceHeight: 0.45,
  maxFaceHeight: 0.65,
  headroom: 0.04,
  maxCentreOffset: 0.05,
} as const;

export type Frame = {
  left: number;
  top: number;
  side: number;
};

export type Subject = {
  headTop: number;
  bottom: number;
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

export function bodyBottom(mask: Mask): number {
  for (let y = mask.height - 1; y >= 0; y--) {
    for (let x = 0; x < mask.width; x++) {
      if ((mask.alpha[y * mask.width + x] ?? 0) >= OPAQUE) {
        return y + 1;
      }
    }
  }
  return 0;
}

export function subjectOf(face: Face, height: number, mask?: Mask): Subject {
  const top = mask ? headTop(face, mask) : undefined;
  return {
    headTop: top ?? face.top - face.height / 4,
    bottom: mask ? bodyBottom(mask) : height,
  };
}

export function portraitFrame(face: Face, subject: Subject): Frame {
  const eyes = eyeLevel(face);
  const centre = faceCentre(face);
  const ideal = Math.max(
    face.height / PORTRAIT.faceHeight,
    (eyes - subject.headTop) / (PORTRAIT.eyeLine - PORTRAIT.headroom),
  );
  const idealTop = eyes - PORTRAIT.eyeLine * ideal;
  if (idealTop + ideal <= subject.bottom) {
    return { left: centre - ideal / 2, top: idealTop, side: ideal };
  }

  const side = Math.max(
    (subject.bottom - subject.headTop) / (1 - PORTRAIT.headroom),
    face.height / PORTRAIT.maxFaceHeight,
  );
  return { left: centre - side / 2, top: subject.bottom - side, side };
}

export function framingProblems(
  face: Face,
  frame: Frame,
  subject: Subject,
  mask?: Mask,
): string[] {
  const problems: string[] = [];
  if (frame.top + frame.side > subject.bottom + 1) {
    problems.push('the body ends above the bottom of the square');
  }
  if (frame.top > subject.headTop - PORTRAIT.headroom * frame.side + 1) {
    problems.push('there is no room above the head');
  }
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
