import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { ImmichUploader, Uploader } from './uploader.ts';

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

const immichConfig = {
  immichUrl: 'https://immich.example.test',
  immichApiKey: 'immich-secret',
  uploadTimeoutMs: 5000,
  maxDownloadBytes: 10000,
};
const assetUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const albumUuid = '11111111-2222-4333-8444-555555555555';

test('ImmichUploader accepts only configured Immich URLs or UUIDs', () => {
  const u = new ImmichUploader(immichConfig);
  assert.equal(u.assetId(assetUuid), assetUuid);
  assert.equal(u.assetId(`https://immich.example.test/photos/${assetUuid}`), assetUuid);
  assert.equal(u.assetId(`https://immich.example.test/api/assets/${assetUuid}/original`), assetUuid);
  assert.equal(u.showUrl(assetUuid), `https://immich.example.test/photos/${assetUuid}`);
  for (const value of [
    `https://evil.test/photos/${assetUuid}`,
    `https://immich.example.test.evil/photos/${assetUuid}`,
    `https://immich.example.test/photos/${assetUuid}?x=1`,
    'not-a-uuid',
    `../${assetUuid}`,
  ]) {
    assert.throws(() => u.assetId(value));
  }
});

test('ImmichUploader uploads asset and adds it to album when immichAlbumId is configured', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const u = new ImmichUploader({ ...immichConfig, immichAlbumId: albumUuid }, async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'immich-secret');
    if (url.endsWith('/api/assets')) {
      const form = init?.body as FormData;
      const file = form.get('assetData') as File;
      assert.equal(file.name, 'image.png');
      assert.equal(file.type, 'image/png');
      assert.ok(String(form.get('deviceAssetId')).startsWith('my-image-mcp-'));
      assert.equal(form.get('deviceId'), 'my-image-mcp');
      assert.ok(form.get('fileCreatedAt'));
      assert.ok(form.get('fileModifiedAt'));
      return Response.json({ id: assetUuid, status: 'created' }, { status: 201 });
    }
    if (url.endsWith(`/api/albums/${albumUuid}/assets`)) {
      assert.equal(method, 'PUT');
      assert.deepEqual(JSON.parse(String(init?.body)), { ids: [assetUuid] });
      return Response.json([{ id: assetUuid, success: true }]);
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  const url = await u.upload(png);
  assert.equal(url, `https://immich.example.test/photos/${assetUuid}`);
  assert.deepEqual(calls, [
    { url: 'https://immich.example.test/api/assets', method: 'POST' },
    { url: `https://immich.example.test/api/albums/${albumUuid}/assets`, method: 'PUT' },
  ]);
});

test('ImmichUploader downloads original asset with x-api-key header', async () => {
  const u = new ImmichUploader(immichConfig, async (input, init) => {
    assert.equal(input, `https://immich.example.test/api/assets/${assetUuid}/original`);
    assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'immich-secret');
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  });
  const result = await u.download(`https://immich.example.test/photos/${assetUuid}`);
  assert.deepEqual(result.data, png);
  assert.equal(result.filename, `${assetUuid}.png`);
  assert.equal(result.contentType, 'image/png');
});
