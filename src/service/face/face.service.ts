import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import sharp from 'sharp';

export const FACE_MODEL_URL =
  'https://qaihub-public-assets.s3.us-west-2.amazonaws.com/qai-hub-models/models/mediapipe_face/releases/v0.68.0/mediapipe_face-onnx-float.zip';

export const FACE_MODEL_SHA256 =
  '06ffe2fa298f66dda229e814614ea13225d68a7d716032e892791c5ef5210308';

const MODEL_FILES = ['face_detector.onnx', 'face_detector.data'];

const INPUT_SIDE = 256;

const MIN_SCORE = 0.5;

const OVERLAP = 0.3;

export type Point = {
  x: number;
  y: number;
};

export type Face = {
  score: number;
  left: number;
  top: number;
  width: number;
  height: number;
  rightEye: Point;
  leftEye: Point;
};

let session: Promise<InferenceSession> | undefined;

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  offset: number;
};

export function readZipEntries(zip: Buffer): ZipEntry[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) {
    throw new Error('The face model archive is not a ZIP file.');
  }
  const count = zip.readUInt16LE(end + 10);
  let position = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index++) {
    const nameLength = zip.readUInt16LE(position + 28);
    const extraLength = zip.readUInt16LE(position + 30);
    const commentLength = zip.readUInt16LE(position + 32);
    entries.push({
      name: zip.toString('utf8', position + 46, position + 46 + nameLength),
      method: zip.readUInt16LE(position + 10),
      compressedSize: zip.readUInt32LE(position + 20),
      offset: zip.readUInt32LE(position + 42),
    });
    position += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function readZipEntry(zip: Buffer, entry: ZipEntry): Buffer {
  const nameLength = zip.readUInt16LE(entry.offset + 26);
  const extraLength = zip.readUInt16LE(entry.offset + 28);
  const start = entry.offset + 30 + nameLength + extraLength;
  const data = zip.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) {
    return Buffer.from(data);
  }
  if (entry.method === 8) {
    return inflateRawSync(data);
  }
  throw new Error(`${entry.name} uses an unsupported ZIP method.`);
}

async function modelPath(): Promise<string> {
  const directory = join(
    process.env.MODEL_CACHE_DIR ?? '.cache/models',
    `mediapipe-face-${FACE_MODEL_SHA256.slice(0, 12)}`,
  );
  const path = join(directory, MODEL_FILES[0]);
  try {
    await readFile(path);
    return path;
  } catch {
    // Not cached yet.
  }

  const response = await fetch(FACE_MODEL_URL, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(
      `The face model answered ${response.status} ${response.statusText}.`,
    );
  }
  const zip = Buffer.from(await response.arrayBuffer());
  const hash = createHash('sha256').update(zip).digest('hex');
  if (hash !== FACE_MODEL_SHA256) {
    throw new Error(
      `The face model archive has the hash ${hash}, not the pinned one.`,
    );
  }
  await mkdir(directory, { recursive: true });
  const entries = readZipEntries(zip);
  for (const file of MODEL_FILES) {
    const entry = entries.find((candidate) =>
      candidate.name.endsWith(`/face_detector_onnx/${file}`),
    );
    if (!entry) {
      throw new Error(`The face model archive has no ${file}.`);
    }
    await writeFile(join(directory, file), readZipEntry(zip, entry));
  }
  return path;
}

function loadSession(): Promise<InferenceSession> {
  session ??= modelPath().then((path) => InferenceSession.create(path));
  return session;
}

export function anchors(): Point[] {
  const result: Point[] = [];
  for (const [stride, perCell] of [
    [16, 2],
    [32, 6],
  ] as const) {
    const cells = INPUT_SIDE / stride;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        for (let k = 0; k < perCell; k++) {
          result.push({ x: (x + 0.5) / cells, y: (y + 0.5) / cells });
        }
      }
    }
  }
  return result;
}

const ANCHORS = anchors();

type Candidate = Face & { area: number };

function overlap(a: Candidate, b: Candidate): number {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  const shared = Math.max(0, right - left) * Math.max(0, bottom - top);
  return shared / (a.area + b.area - shared);
}

export function decodeDetections(
  coords: Float32Array,
  scores: Float32Array,
): Candidate[] {
  const candidates: Candidate[] = [];
  for (let index = 0; index < ANCHORS.length; index++) {
    const score =
      1 / (1 + Math.exp(-Math.max(-100, Math.min(100, scores[index] ?? 0))));
    if (score < MIN_SCORE) {
      continue;
    }
    const anchor = ANCHORS[index] as Point;
    const raw = coords.subarray(index * 16, index * 16 + 16);
    const value = (offset: number) => (raw[offset] ?? 0) / INPUT_SIDE;
    const width = value(2);
    const height = value(3);
    candidates.push({
      score,
      left: anchor.x + value(0) - width / 2,
      top: anchor.y + value(1) - height / 2,
      width,
      height,
      area: width * height,
      rightEye: { x: anchor.x + value(4), y: anchor.y + value(5) },
      leftEye: { x: anchor.x + value(6), y: anchor.y + value(7) },
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const merged: Candidate[] = [];
  const used = new Set<Candidate>();
  for (const candidate of candidates) {
    if (used.has(candidate)) {
      continue;
    }
    const group = candidates.filter(
      (other) => !used.has(other) && overlap(candidate, other) > OVERLAP,
    );
    const total = group.reduce((sum, other) => sum + other.score, 0);
    const mean = (pick: (face: Candidate) => number) =>
      group.reduce((sum, other) => sum + pick(other) * other.score, 0) / total;
    const width = mean((face) => face.width);
    const height = mean((face) => face.height);
    merged.push({
      score: candidate.score,
      left: mean((face) => face.left),
      top: mean((face) => face.top),
      width,
      height,
      area: width * height,
      rightEye: {
        x: mean((face) => face.rightEye.x),
        y: mean((face) => face.rightEye.y),
      },
      leftEye: {
        x: mean((face) => face.leftEye.x),
        y: mean((face) => face.leftEye.y),
      },
    });
    for (const other of group) {
      used.add(other);
    }
  }
  return merged;
}

export async function detectFaces(image: Buffer): Promise<Face[]> {
  const { width, height } = await sharp(image).metadata();
  if (!width || !height) {
    throw new Error('The photo has no size.');
  }
  const scale = INPUT_SIDE / Math.max(width, height);
  const padLeft = (INPUT_SIDE - width * scale) / 2;
  const padTop = (INPUT_SIDE - height * scale) / 2;
  const { data } = await sharp(image)
    .removeAlpha()
    .resize(INPUT_SIDE, INPUT_SIDE, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = INPUT_SIDE * INPUT_SIDE;
  const input = new Float32Array(3 * pixels);
  for (let index = 0; index < pixels; index++) {
    for (let channel = 0; channel < 3; channel++) {
      input[channel * pixels + index] = (data[index * 3 + channel] ?? 0) / 255;
    }
  }

  const model = await loadSession();
  const output = await model.run({
    image: new Tensor('float32', input, [1, 3, INPUT_SIDE, INPUT_SIDE]),
  });
  const tensor = (name: string) => output[name]?.data as Float32Array;
  const coords = new Float32Array([
    ...tensor('box_coords_1'),
    ...tensor('box_coords_2'),
  ]);
  const scores = new Float32Array([
    ...tensor('box_scores_1'),
    ...tensor('box_scores_2'),
  ]);

  const toImage = (point: Point): Point => ({
    x: (point.x * INPUT_SIDE - padLeft) / scale,
    y: (point.y * INPUT_SIDE - padTop) / scale,
  });
  return decodeDetections(coords, scores).map((face) => {
    const corner = toImage({ x: face.left, y: face.top });
    return {
      score: face.score,
      left: corner.x,
      top: corner.y,
      width: (face.width * INPUT_SIDE) / scale,
      height: (face.height * INPUT_SIDE) / scale,
      rightEye: toImage(face.rightEye),
      leftEye: toImage(face.leftEye),
    };
  });
}

export function mainFace(faces: Face[]): Face | undefined {
  return [...faces].sort((a, b) => b.width * b.height - a.width * a.height)[0];
}
