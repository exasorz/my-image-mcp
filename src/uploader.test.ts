import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Uploader } from './uploader.ts';

const config = { uploadBaseUrl: 'https://img.example.test', uploadApiKey: 'secret', uploadPath: '/upload', showPath: '/show', uploadTimeoutMs: 5000, maxDownloadBytes: 10000 };
const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: 'red' } }).png().toBuffer();

test('accepts only configured image URLs or safe filenames', () => {
  const u = new Uploader(config);
  assert.equal(u.filename('https://img.example.test/show/abc-1.png'), 'abc-1.png');
  assert.equal(u.showUrl('abc.png'), 'https://img.example.test/show/abc.png');
  for (const value of ['https://evil.test/show/abc.png', 'https://img.example.test.evil/show/abc.png', 'https://img.example.test/show/../abc.png', 'https://img.example.test/show/abc.png?x=1', 'abc/def.png', '%2e%2e.png']) {
    assert.throws(() => u.filename(value));
  }
});

test('detects AVIF rather than generic HEIF for uploads', async () => {
  const avif = await sharp(png).avif().toBuffer();
  assert.deepEqual(await new Uploader(config).detect(avif), { extension: 'avif', contentType: 'image/avif' });
});

test('uploads the detected image format using multipart and bearer authentication', async () => {
  const u = new Uploader(config, async (input, init) => {
    assert.equal(input, 'https://img.example.test/upload');
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer secret');
    const file = (init?.body as FormData).get('file') as File;
    assert.equal(file.name, 'image.png');
    assert.equal(file.type, 'image/png');
    return Response.json({ filename: 'result.png' });
  });
  assert.equal(await u.upload(png), 'https://img.example.test/show/result.png');
});

test('rejects redirects, non-images and oversized streamed responses', async () => {
  for (const response of [new Response(null, { status: 302, headers: { location: 'https://evil.test/' } }), new Response('bad', { headers: { 'content-type': 'text/plain' } }), new Response(png, { headers: { 'content-type': 'image/png' } })]) {
    const u = new Uploader({ ...config, maxDownloadBytes: 4 }, async () => response);
    await assert.rejects(u.download('image.png'));
  }
});

test('downloads valid image data', async () => {
  const u = new Uploader(config, async () => new Response(png, { headers: { 'content-type': 'image/png' } }));
  assert.deepEqual((await u.download('image.png')).data, png);
});
