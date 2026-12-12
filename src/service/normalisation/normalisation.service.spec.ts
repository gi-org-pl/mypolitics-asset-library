import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  contentHash,
  findUnsafeSvgContent,
  normalise,
  readImageInfo,
  recolourSvg,
  squareSvg,
  markShare,
  checkTileFit,
  framePortrait,
} from './normalisation.service.ts';
import type { Face } from '../face/face.service.ts';

const SVG = Buffer.from(
  '<?xml version="1.0"?>\n<!-- comment -->\n<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><title>Flag</title><rect width="300" height="200" fill="#003399"/></svg>',
);

function noise(width: number, height: number): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let index = 0; index < pixels.length; index++) {
    pixels[index] = (index * 7919) % 251;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

function plain(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 200, g: 0, b: 0, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe('normalise', () => {
  it('optimises an SVG logo and centres it on a square with a margin', async () => {
    const file = await normalise(SVG, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
    });

    assert.equal(file.mime, 'image/svg+xml');
    assert.equal(file.extension, 'svg');
    assert.equal(file.width, 341);
    assert.equal(file.height, 341);
    assert.match(
      file.data.toString(),
      /^<svg[^>]* width="341" height="341" viewBox="-20.455 -70.455 340.909 340.909"/,
    );
    assert.deepEqual(await readImageInfo(file.data), {
      format: 'svg',
      width: 341,
      height: 341,
    });
    assert.doesNotMatch(file.data.toString(), /comment|<\?xml/);
    assert.equal(file.hash, contentHash(file.data));
    assert.match(file.hash, /^[0-9a-f]{8}$/);
  });

  it('refuses an SVG with a script', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
    );

    await assert.rejects(
      normalise(svg, {
        format: 'logo',
        shape: 'square',
        removeBackground: false,
      }),
      /contains a script/,
    );
  });

  it('refuses an SVG as a photo', async () => {
    await assert.rejects(
      normalise(SVG, {
        format: 'photo',
        shape: 'square',
        removeBackground: false,
      }),
      /photo has to be/,
    );
  });

  it('refuses a photo below the minimum size', async () => {
    await assert.rejects(
      normalise(await noise(90, 120), {
        format: 'photo',
        shape: 'square',
        removeBackground: false,
      }),
      /at least 100 px/,
    );
  });

  it('fits a raster logo into a transparent 512 px square', async () => {
    const file = await normalise(await plain(1000, 500), {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
    });

    assert.equal(file.mime, 'image/webp');
    assert.deepEqual([file.width, file.height], [512, 512]);
    const corner = await sharp(file.data)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert.equal(corner[3], 0);
  });

  it('does not enlarge a small logo, only makes it square', async () => {
    const file = await normalise(await plain(200, 100), {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
    });

    assert.deepEqual([file.width, file.height], [227, 227]);
  });

  it('refuses files that are not images', async () => {
    await assert.rejects(
      normalise(Buffer.from('hello'), {
        format: 'logo',
        shape: 'square',
        removeBackground: false,
      }),
      /not an image/,
    );
  });

  it('refuses a GIF', async () => {
    const gif = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: '#ffffff',
      },
    })
      .gif()
      .toBuffer();

    await assert.rejects(
      normalise(gif, {
        format: 'logo',
        shape: 'square',
        removeBackground: false,
      }),
      /a gif image/,
    );
  });
});

describe('normalise with the original shape', () => {
  it('keeps the proportions of an SVG logo', async () => {
    const file = await normalise(SVG, {
      format: 'logo',
      shape: 'original',
      removeBackground: false,
    });

    assert.deepEqual([file.width, file.height], [300, 200]);
    assert.match(file.data.toString(), /^<svg[^>]* width="300" height="200"/);
  });

  it('fits a raster logo within 512 px without padding', async () => {
    const file = await normalise(await plain(1000, 500), {
      format: 'logo',
      shape: 'original',
      removeBackground: false,
    });

    assert.deepEqual([file.width, file.height], [512, 256]);
  });

  it('keeps the whole photo within 512 px', async () => {
    const file = await normalise(await noise(800, 600), {
      format: 'photo',
      shape: 'original',
      removeBackground: false,
    });

    assert.deepEqual([file.width, file.height], [512, 384]);
  });
});

describe('normalise with a background and a crop', () => {
  it('puts an SVG mark on a full square of the colour', async () => {
    const file = await normalise(SVG, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#870f57',
    });
    const corner = await sharp(file.data)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();

    assert.equal(file.width, file.height);
    assert.match(file.data.toString(), /<rect [^>]*fill="#870f57"/);
    assert.deepEqual([...corner].slice(0, 3), [0x87, 0x0f, 0x57]);
  });

  it('puts a raster mark on an opaque square of the colour', async () => {
    const file = await normalise(await plain(300, 100), {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#ffffff',
    });
    const metadata = await sharp(file.data).stats();

    assert.equal(file.width, file.height);
    assert.equal(metadata.isOpaque, true);
  });

  it('keeps only the cropped part of a raster image', async () => {
    const file = await normalise(await plain(400, 100), {
      format: 'logo',
      shape: 'original',
      removeBackground: false,
      crop: { left: 0, top: 0, width: 0.25, height: 1 },
    });

    assert.deepEqual([file.width, file.height], [100, 100]);
  });

  it('crops an SVG through its view box', async () => {
    const file = await normalise(SVG, {
      format: 'logo',
      shape: 'original',
      removeBackground: false,
      crop: { left: 0, top: 0, width: 0.5, height: 1 },
    });

    assert.match(file.data.toString(), /viewBox="0 0 150 200"/);
    assert.deepEqual([file.width, file.height], [150, 200]);
  });

  it('refuses a background on a photo or an original logo', async () => {
    await assert.rejects(
      normalise(SVG, {
        format: 'logo',
        shape: 'original',
        removeBackground: false,
        background: '#ffffff',
      }),
      /Only a square logo/,
    );
  });
});

describe('recolourSvg', () => {
  it('changes the listed colours and leaves the others', () => {
    assert.equal(
      recolourSvg(
        '<svg><path fill="#263778"/><path style="fill:#E51C3E"/><path fill="url(#g)"/></svg>',
        [{ from: '#263778', to: '#ffffff' }],
      ),
      '<svg><path fill="#ffffff"/><path style="fill:#E51C3E"/><path fill="url(#g)"/></svg>',
    );
  });

  it('paints every colour and the default fill with *', () => {
    assert.equal(
      recolourSvg('<svg fill="#000"><path fill="#c11f20"/><path/></svg>', [
        { from: '*', to: '#ffffff' },
      ]),
      '<svg fill="#ffffff"><path fill="#ffffff"/><path/></svg>',
    );
  });
});

describe('recolourSvg with black', () => {
  it('also changes the default fill, which is black', () => {
    assert.equal(
      recolourSvg('<svg><path/></svg>', [{ from: '#000000', to: '#ffffff' }]),
      '<svg fill="#ffffff"><path/></svg>',
    );
  });
});

describe('markShare and checkTileFit', () => {
  it('sizes a mark so that all of it stays inside the circle', async () => {
    const square = await sharp({
      create: { width: 100, height: 100, channels: 4, background: '#000000' },
    })
      .png()
      .toBuffer();
    const wide = await sharp({
      create: { width: 400, height: 40, channels: 4, background: '#000000' },
    })
      .png()
      .toBuffer();

    assert.ok(Math.abs((await markShare(square)) - 0.566) < 0.01);
    assert.ok(Math.abs((await markShare(wide)) - 0.65) < 0.01);
  });

  it('reports a logo that leaves the circle or the centre', async () => {
    const tile = await sharp({
      create: { width: 400, height: 400, channels: 3, background: '#123456' },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 200,
              height: 200,
              channels: 3,
              background: '#ffffff',
            },
          })
            .png()
            .toBuffer(),
          left: 190,
          top: 190,
        },
      ])
      .png()
      .toBuffer();

    const errors = await checkTileFit(tile, '#123456');

    assert.equal(errors.length, 2);
    assert.match(errors[0] ?? '', /outside the circle/);
    assert.match(errors[1] ?? '', /off the centre/);
  });
});

describe('tiles', () => {
  it('trims the empty space around a raster mark before centring it', async () => {
    const mark = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([
        {
          input: await plain(100, 100),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    const file = await normalise(mark, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#003399',
    });

    assert.deepEqual([file.width, file.height], [175, 175]);
  });

  it('paints a transparent raster mark in one colour', async () => {
    const mark = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 4,
        background: { r: 200, g: 0, b: 0, alpha: 1 },
      },
    })
      .extend({
        top: 10,
        bottom: 10,
        left: 10,
        right: 10,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
    const file = await normalise(mark, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#003399',
      recolour: [{ from: '*', to: '#ffffff' }],
    });
    const centre = await sharp(file.data)
      .extract({
        left: Math.floor(file.width / 2),
        top: Math.floor(file.height / 2),
        width: 1,
        height: 1,
      })
      .raw()
      .toBuffer();

    assert.deepEqual([...centre].slice(0, 3), [255, 255, 255]);
  });
});

describe('knockout and raster recolouring', () => {
  it('cuts out a plain background and changes one colour of a raster mark', async () => {
    const mark = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: '#ffffff',
      },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 100,
              height: 100,
              channels: 3,
              background: '#1f4fa3',
            },
          })
            .png()
            .toBuffer(),
          left: 50,
          top: 50,
        },
      ])
      .png()
      .toBuffer();
    const file = await normalise(mark, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#123456',
      knockout: true,
      recolour: [{ from: '#1f4fa3', to: '#ffffff' }],
    });
    const { data, info } = await sharp(file.data)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const centre =
      (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) *
      info.channels;

    assert.deepEqual([...data.subarray(centre, centre + 3)], [255, 255, 255]);
    assert.deepEqual([...data.subarray(0, 3)], [0x12, 0x34, 0x56]);
  });
});

describe('knockout', () => {
  it('cuts out only the background that touches the edges', async () => {
    const ring = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#ffffff"/><rect x="40" y="40" width="120" height="120" fill="#000000"/><rect x="80" y="80" width="40" height="40" fill="#ffffff"/></svg>',
    );
    const png = await sharp(ring).png().toBuffer();
    const file = await normalise(png, {
      format: 'logo',
      shape: 'square',
      removeBackground: false,
      background: '#c00000',
      knockout: true,
    });
    const { data, info } = await sharp(file.data)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const centre =
      (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) *
      info.channels;

    assert.deepEqual([...data.subarray(centre, centre + 3)], [255, 255, 255]);
    assert.deepEqual([...data.subarray(0, 3)], [0xc0, 0, 0]);
  });
});

describe('findUnsafeSvgContent', () => {
  it('finds external references and event handlers', () => {
    assert.equal(
      findUnsafeSvgContent('<image href="https://example.com/a.png"/>'),
      'a link to an external resource',
    );
    assert.equal(
      findUnsafeSvgContent('<rect onclick="x()"/>'),
      'an event handler attribute',
    );
    assert.equal(
      findUnsafeSvgContent('<style>@import "x.css";</style>'),
      'a CSS @import',
    );
  });

  it('accepts internal references and embedded images', () => {
    assert.equal(
      findUnsafeSvgContent(
        '<use href="#a"/><rect fill="url(#g)"/><image href="data:image/png;base64,AAAA"/>',
      ),
      undefined,
    );
  });
});

describe('squareSvg', () => {
  it('adds a view box when the SVG has only a size', () => {
    assert.deepEqual(
      squareSvg('<svg width="40" height="20"><g/></svg>', 40, 20),
      {
        side: 45,
        svg: '<svg width="45" height="45" viewBox="-2.727 -12.727 45.455 45.455"><g/></svg>',
      },
    );
  });

  it('keeps the origin of an existing view box', () => {
    const { svg } = squareSvg(
      '<svg viewBox="10 10 100 50" width="200"><g/></svg>',
      200,
      100,
    );

    assert.match(svg, /viewBox="3.182 -21.818 113.636 113.636"/);
  });
});

function faceAt(x: number, eyes: number, height: number): Face {
  return {
    score: 0.9,
    left: x - height / 2,
    top: eyes - height * 0.3,
    width: height,
    height,
    rightEye: { x: x - height / 5, y: eyes },
    leftEye: { x: x + height / 5, y: eyes },
  };
}

async function alphaAt(image: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * 4 + 3] ?? -1;
}

describe('framePortrait', () => {
  it('frames the face like an ID photo', async () => {
    const tile = await framePortrait(await noise(800, 600), false, async () => [
      faceAt(400, 250, 180),
    ]);

    assert.deepEqual(
      [
        (await sharp(tile).metadata()).width,
        (await sharp(tile).metadata()).height,
      ],
      [400, 400],
    );
  });

  it('enlarges a small portrait by at most 1.5 and pads its sides', async () => {
    const tile = await framePortrait(await noise(110, 137), false, async () => [
      faceAt(40, 50, 50),
    ]);
    const { width, height } = await sharp(tile).metadata();

    assert.deepEqual([width, height], [167, 167]);
    assert.equal(await alphaAt(tile, 0, 80), 0);
  });

  it('zooms a tight portrait in until the body reaches the bottom', async () => {
    const tile = await framePortrait(await noise(110, 137), false, async () => [
      faceAt(55, 80, 50),
    ]);
    const { width, height } = await sharp(tile).metadata();

    assert.deepEqual([width, height], [132, 132]);
    assert.equal(await alphaAt(tile, 66, 131), 255);
  });

  it('refuses a photo without a face', async () => {
    await assert.rejects(
      framePortrait(await noise(400, 400), false, async () => []),
      /No face was found/,
    );
  });

  it('refuses a face too small for the minimum size', async () => {
    await assert.rejects(
      framePortrait(await noise(400, 400), false, async () => [
        faceAt(200, 200, 25),
      ]),
      /face is too small/,
    );
  });
});
