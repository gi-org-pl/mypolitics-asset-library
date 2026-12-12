import {
  AutoModel,
  AutoProcessor,
  env,
  RawImage,
  type PreTrainedModel,
  type Processor,
  type Tensor,
} from '@huggingface/transformers';
import sharp from 'sharp';

export const BACKGROUND_MODEL = 'Xenova/modnet';

export const BACKGROUND_MODEL_REVISION =
  'fa2fa546052fba4c08921230a26cc69a333fca12';

const MIN_FOREGROUND = 0.05;

const MAX_FOREGROUND = 0.95;

type ModelOutput = {
  output: Tensor;
};

type Segmenter = {
  model: PreTrainedModel;
  processor: Processor;
};

let segmenter: Promise<Segmenter> | undefined;

function loadSegmenter(): Promise<Segmenter> {
  env.cacheDir = process.env.MODEL_CACHE_DIR ?? '.cache/models';
  segmenter ??= Promise.all([
    AutoModel.from_pretrained(BACKGROUND_MODEL, {
      revision: BACKGROUND_MODEL_REVISION,
      dtype: 'fp32',
    }),
    AutoProcessor.from_pretrained(BACKGROUND_MODEL, {
      revision: BACKGROUND_MODEL_REVISION,
    }),
  ]).then(([model, processor]) => ({ model, processor }));
  return segmenter;
}

export function foregroundShare(alpha: Buffer): number {
  let opaque = 0;
  for (const value of alpha) {
    if (value >= 128) {
      opaque++;
    }
  }
  return alpha.length === 0 ? 0 : opaque / alpha.length;
}

export async function removeBackground(input: Buffer): Promise<Buffer> {
  const { data: rgb, info } = await sharp(input)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const image = new RawImage(
    new Uint8ClampedArray(rgb),
    info.width,
    info.height,
    3,
  );

  const { model, processor } = await loadSegmenter();
  const { pixel_values } = await processor(image);
  const { output } = (await model({ input: pixel_values })) as ModelOutput;
  const matte = await RawImage.fromTensor(
    output.squeeze(0).mul(255).to('uint8'),
  ).resize(info.width, info.height);
  const alpha = Buffer.from(matte.data);

  const share = foregroundShare(alpha);
  if (share < MIN_FOREGROUND || share > MAX_FOREGROUND) {
    throw new Error(
      `Removing the background left ${Math.round(share * 100)}% of the photo; run it again with remove_background=false.`,
    );
  }

  return sharp(rgb, {
    raw: { width: info.width, height: info.height, channels: 3 },
  })
    .joinChannel(alpha, {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
    .png()
    .toBuffer();
}
