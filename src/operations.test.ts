import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { getImageInfo, MAX_IMAGE_BYTES, operationsSchema, outputSchema, transformImage } from './operations.ts';

async function sample(width = 8, height = 6): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 3;
      pixels[index] = x * 25;
      pixels[index + 1] = y * 35;
      pixels[index + 2] = 100;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

test('schemas validate supported operations and reject invalid parameters', () => {
  assert.equal(operationsSchema.parse([{ type: 'resize', width: 5 }]).length, 1);
  assert.equal(operationsSchema.safeParse([{ type: 'resize' }]).success, false);
  assert.equal(operationsSchema.safeParse([{ type: 'extract', left: -1, top: 0, width: 2, height: 2 }]).success, false);
  assert.equal(operationsSchema.safeParse([{ type: 'sharpen', y1: 2 }]).success, false);
  assert.equal(operationsSchema.safeParse(Array.from({ length: 21 }, () => ({ type: 'grayscale' }))).success, false);
  assert.equal(outputSchema.safeParse({ format: 'jpeg', lossless: true }).success, true);
});

test('getImageInfo reports detected image metadata and enforces input resource limits', async () => {
  const input = await sample();
  const info = await getImageInfo(input);
  assert.deepEqual({ format: info.format, width: info.width, height: info.height, bytes: info.bytes }, { format: 'png', width: 8, height: 6, bytes: input.length });
  await assert.rejects(() => getImageInfo(Buffer.alloc(MAX_IMAGE_BYTES + 1)), /bytes/);
});

test('operations run in declared order and return encoded output metadata', async () => {
  const input = await sample();
  const result = await transformImage(input, [
    { type: 'extract', left: 1, top: 1, width: 6, height: 4 },
    { type: 'resize', width: 3, height: 2, fit: 'fill' },
    { type: 'grayscale' },
  ], { format: 'webp', quality: 70 });
  assert.deepEqual({ format: result.format, width: result.width, height: result.height, bytes: result.bytes }, { format: 'webp', width: 3, height: 2, bytes: result.data.length });
  assert.equal((await sharp(result.data).metadata()).format, 'webp');
  const reversed = await transformImage(input, [
    { type: 'resize', width: 3, height: 2, fit: 'fill' },
    { type: 'extract', left: 1, top: 1, width: 2, height: 1 },
  ]);
  assert.deepEqual([reversed.width, reversed.height], [2, 1]);
});

test('extract bounds and unsupported encoder options are rejected', async () => {
  const input = await sample();
  await assert.rejects(() => transformImage(input, [{ type: 'extract', left: 7, top: 0, width: 2, height: 1 }]), /outside/);
  await assert.rejects(() => transformImage(input, [], { format: 'jpeg', lossless: true }), /only supported/);
});

test('composite resolves overlay asynchronously and validates its bounds', async () => {
  const input = await sample();
  const overlay = await sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
  const references: string[] = [];
  const result = await transformImage(input, [{ type: 'composite', overlay: 'overlay.png', left: 1, top: 2, opacity: 0.5 }], { format: 'png' }, async (reference) => {
    references.push(reference);
    return overlay;
  });
  assert.equal(result.format, 'png');
  assert.deepEqual(references, ['overlay.png']);
  await assert.rejects(() => transformImage(input, [{ type: 'composite', overlay: 'bad', left: 7, top: 0 }], {}, async () => overlay), /outside/);
  await assert.rejects(() => transformImage(input, [{ type: 'composite', overlay: 'bad', left: 0, top: 0 }]), /resolver/);
});

test('allowed deterministic operations execute across sharp methods', async () => {
  const result = await transformImage(await sample(), [
    { type: 'autoOrient' }, { type: 'rotate', angle: 90 }, { type: 'flip' }, { type: 'flop' },
    { type: 'blur', sigma: 0.5 }, { type: 'sharpen' }, { type: 'modulate', brightness: 1.1 },
    { type: 'extend', right: 1, background: '#fff' }, { type: 'trim', threshold: 0 },
  ]);
  assert.ok(result.width > 0 && result.height > 0);
});
