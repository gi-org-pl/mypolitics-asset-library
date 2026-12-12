import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
  anchors,
  decodeDetections,
  readZipEntries,
  readZipEntry,
} from './face.service.ts';

function zipOf(name: string, content: Buffer): Buffer {
  const data = deflateRawSync(content);
  const nameBytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  const centralOffset = local.length + nameBytes.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([local, nameBytes, data, central, nameBytes, end]);
}

describe('readZipEntries', () => {
  it('reads a deflated file from an archive', () => {
    const zip = zipOf('model/face_detector.onnx', Buffer.from('weights'));
    const [entry] = readZipEntries(zip);

    assert.equal(entry?.name, 'model/face_detector.onnx');
    assert.equal(entry && readZipEntry(zip, entry).toString(), 'weights');
  });
});

describe('decodeDetections', () => {
  it('has the 896 anchors of the BlazeFace model', () => {
    assert.equal(anchors().length, 896);
  });

  it('decodes the confident box around its anchor and merges its neighbours', () => {
    const count = anchors().length;
    const coords = new Float32Array(count * 16);
    const scores = new Float32Array(count).fill(-10);
    for (const index of [0, 1]) {
      scores[index] = 5;
      coords.set([0, 0, 64, 64, -16, -8, 16, -8], index * 16);
    }

    const [face, ...rest] = decodeDetections(coords, scores);
    const anchor = anchors()[0];

    assert.equal(rest.length, 0);
    assert.ok(face && anchor);
    assert.ok(Math.abs(face.width - 0.25) < 1e-6);
    assert.ok(Math.abs(face.left - (anchor.x - 0.125)) < 1e-6);
    assert.ok(Math.abs(face.rightEye.x - (anchor.x - 1 / 16)) < 1e-6);
  });
});
