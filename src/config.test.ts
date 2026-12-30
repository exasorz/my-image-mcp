import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, readConfig } from './config.ts';

const env = { IMAGE_API_BASE_URL: 'https://api.example.test/v1', IMAGE_API_KEY: 'secret', IMAGE_MODEL: 'model', UPLOAD_BASE_URL: 'https://img.example.test', UPLOAD_API_KEY: 'secret' };

test('applies defaults and normalizes base URLs', () => {
  const config = readConfig({ ...env, UPLOAD_BASE_URL: 'https://img.example.test/' });
  assert.equal(config.uploaderType, 'proprietary');
  if (config.uploaderType !== 'proprietary') throw new Error('unexpected uploaderType');
  assert.equal(config.uploadBaseUrl, 'https://img.example.test');
  assert.equal(config.maxDownloadBytes, 26214400);
});

test('supports immich uploader configuration and optional album ID', () => {
  const albumId = '11111111-2222-3333-4444-555555555555';
  const config = readConfig({
    IMAGE_API_BASE_URL: 'https://api.example.test/v1',
    IMAGE_API_KEY: 'secret',
    IMAGE_MODEL: 'model',
    UPLOADER_TYPE: 'immich',
    IMMICH_URL: 'https://immich.example.test/api/',
    IMMICH_API_KEY: 'immich-secret',
    IMMICH_ALBUM_ID: albumId,
  });
  assert.equal(config.uploaderType, 'immich');
  if (config.uploaderType !== 'immich') throw new Error('unexpected uploaderType');
  assert.equal(config.immichUrl, 'https://immich.example.test');
  assert.equal(config.immichApiKey, 'immich-secret');
  assert.equal(config.immichAlbumId, albumId);

  assert.throws(() => readConfig({ IMAGE_API_BASE_URL: 'https://api.example.test/v1', IMAGE_API_KEY: 'secret', IMAGE_MODEL: 'model', UPLOADER_TYPE: 'immich' }));
  assert.throws(() => readConfig({ IMAGE_API_BASE_URL: 'https://api.example.test/v1', IMAGE_API_KEY: 'secret', IMAGE_MODEL: 'model', UPLOADER_TYPE: 'immich', IMMICH_URL: 'https://immich.example.test', IMMICH_API_KEY: 'k', IMMICH_ALBUM_ID: 'not-a-uuid' }));
  assert.throws(() => readConfig({ ...env, UPLOADER_TYPE: 's3' }));
});

test('rejects missing credentials, invalid URLs and invalid limits', () => {
  assert.throws(() => readConfig({ ...env, UPLOAD_API_KEY: '' }));
  assert.throws(() => readConfig({ ...env, UPLOAD_BASE_URL: 'https://user:pass@example.test/' }));
  assert.throws(() => readConfig({ ...env, MAX_DOWNLOAD_BYTES: '-1' }));
  assert.throws(() => readConfig({ ...env, SHOW_PATH: '/show/../invalid' }));
  assert.throws(() => readConfig({ ...env, IMAGE_API_TIMEOUT_MS: '2147483648' }));
});

test('loads an explicitly selected env file and lets process environment override it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'image-mcp-config-'));
  const file = join(directory, 'production.env');
  const original = process.env.IMAGE_API_KEY;
  try {
    await writeFile(file, [
      'IMAGE_API_BASE_URL=https://api.example.test/v1',
      'IMAGE_API_KEY=file-key',
      'IMAGE_MODEL=file-model',
      'UPLOAD_BASE_URL=https://uploader.example.test',
      'UPLOAD_API_KEY=file-upload-key',
    ].join('\n'), 'utf8');
    process.env.IMAGE_API_KEY = 'injected-secret';
    const config = loadConfig({ envFile: file });
    assert.equal(config.imageApiKey, 'injected-secret');
    assert.equal(config.imageModel, 'file-model');
  } finally {
    if (original === undefined) delete process.env.IMAGE_API_KEY;
    else process.env.IMAGE_API_KEY = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test('fails clearly when an explicitly selected env file is missing', () => {
  assert.throws(() => loadConfig({ envFile: join(tmpdir(), 'not-a-real-image-mcp.env') }), /見つかりません/);
});
