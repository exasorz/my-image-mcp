import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import sharp from 'sharp';

const sample = await sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } }).png().toBuffer();

test('stdio MCP tools generate, edit, transform, inspect and upload images', async () => {
  const stored = new Map<string, Buffer>([['input.png', sample]]);
  let counter = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    if (req.url === '/v1/images/generations' || req.url === '/v1/images/edits') {
      assert.equal(req.headers.authorization, 'Bearer api-secret');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: sample.toString('base64') }] }));
    } else if (req.url === '/upload') {
      assert.equal(req.headers.authorization, 'Bearer upload-secret');
      const request = new Request('http://localhost/upload', { method: 'POST', headers: { 'content-type': req.headers['content-type']! }, body });
      const form = await request.formData();
      const file = form.get('file') as File;
      const name = `result${++counter}.${file.name.split('.').pop()}`;
      stored.set(name, Buffer.from(await file.arrayBuffer()));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ filename: name }));
    } else if (req.url?.startsWith('/show/')) {
      const image = stored.get(req.url.slice('/show/'.length));
      if (!image) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(image);
    } else res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const transport = new StdioClientTransport({ command: process.execPath, args: ['src/index.ts'], cwd: process.cwd(), env: { ...process.env as Record<string, string>, IMAGE_API_BASE_URL: `${origin}/v1`, IMAGE_API_KEY: 'api-secret', IMAGE_MODEL: 'test-model', UPLOAD_BASE_URL: origin, UPLOAD_API_KEY: 'upload-secret' }, stderr: 'pipe' });
  const client = new Client({ name: 'test', version: '1.0.0' });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    const names = tools.map(tool => tool.name).sort();
    assert.deepEqual(names, ['edit_image', 'generate_image', 'get_image_info', 'guide_image_prompt', 'transform_image']);
    for (const name of ['generate_image', 'edit_image']) {
      const tool = tools.find(item => item.name === name)!;
      const n = tool.inputSchema.properties?.n as { description?: string; minimum?: number; maximum?: number };
      assert.match(n.description ?? '', /0は指定できません/);
      assert.equal(n.minimum, 1);
      assert.equal(n.maximum, 4);
    }
    const run = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      assert(Array.isArray(result.content));
      assert.equal(result.content[0]?.type, 'text');
      return JSON.parse((result.content[0] as { text: string }).text);
    };
    const generated = await run('generate_image', { prompt: 'red image' });
    assert.match(JSON.stringify(generated), /result1\.png/);
    const edited = await run('edit_image', { image: 'input.png', prompt: 'change image' });
    assert.match(JSON.stringify(edited), /result2\.png/);
    const transformed = await run('transform_image', { image: 'input.png', operations: [{ type: 'resize', width: 2 }] });
    assert.match(JSON.stringify(transformed), /result3\.png/);
    const metadata = await sharp(stored.get('result3.png')!).metadata();
    assert.equal(metadata.width, 2);
    const info = await run('get_image_info', { image: 'input.png' });
    assert.equal(info.width, 4);
    const guideStep1 = await run('guide_image_prompt', { user_request: '赤い猫', subject: '赤い猫' });
    assert.equal(guideStep1.status, 'needs_clarification');
    assert.equal(guideStep1.missing.length, 6);
    const guideStep2 = await run('guide_image_prompt', {
      subject: '赤い猫',
      action_pose: '座っている',
      background: '白い部屋',
      style: 'アニメ調',
      composition: '全身',
      lighting_color: '柔らかい自然光',
      size: '1024x1024',
    });
    assert.equal(guideStep2.status, 'ready_for_approval');
    assert.equal(guideStep2.complete, true);
    const rejected = await client.callTool({ name: 'get_image_info', arguments: { image: 'https://evil.test/show/other.png' } });
    assert.equal(rejected.isError, true);
  } finally {
    await client.close();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});

test('stdio MCP tools work with immich uploader and album assignment', async () => {
  const stored = new Map<string, Buffer>();
  const albumAssets: string[] = [];
  const generatedId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const albumId = '11111111-2222-4333-8444-555555555555';
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    if (req.url === '/v1/images/generations') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: sample.toString('base64') }] }));
    } else if (req.url === '/api/assets' && req.method === 'POST') {
      assert.equal(req.headers['x-api-key'], 'immich-secret');
      const request = new Request('http://localhost/api/assets', { method: 'POST', headers: { 'content-type': req.headers['content-type']! }, body });
      const form = await request.formData();
      const file = form.get('assetData') as File;
      stored.set(generatedId, Buffer.from(await file.arrayBuffer()));
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: generatedId, status: 'created' }));
    } else if (req.url === `/api/albums/${albumId}/assets` && req.method === 'PUT') {
      assert.equal(req.headers['x-api-key'], 'immich-secret');
      const payload = JSON.parse(body.toString('utf8')) as { ids: string[] };
      albumAssets.push(...payload.ids);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload.ids.map(id => ({ id, success: true }))));
    } else if (req.url === `/api/assets/${generatedId}/original` && req.method === 'GET') {
      assert.equal(req.headers['x-api-key'], 'immich-secret');
      const image = stored.get(generatedId);
      if (!image) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(image);
    } else res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['src/index.ts'],
    cwd: process.cwd(),
    env: {
      ...process.env as Record<string, string>,
      IMAGE_API_BASE_URL: `${origin}/v1`,
      IMAGE_API_KEY: 'api-secret',
      IMAGE_MODEL: 'test-model',
      UPLOADER_TYPE: 'immich',
      IMMICH_URL: origin,
      IMMICH_API_KEY: 'immich-secret',
      IMMICH_ALBUM_ID: albumId,
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'test-immich', version: '1.0.0' });
  try {
    await client.connect(transport);
    const run = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      assert(Array.isArray(result.content));
      assert.equal(result.content[0]?.type, 'text');
      return JSON.parse((result.content[0] as { text: string }).text);
    };
    const generatedJson = (await run('generate_image', { prompt: 'red image' })) as { urls: string[] };
    assert.deepEqual(generatedJson.urls, [`${origin}/photos/${generatedId}`]);
    assert.deepEqual(albumAssets, [generatedId]);

    const infoJson = (await run('get_image_info', { image: generatedJson.urls[0] })) as { width: number; height: number };
    assert.equal(infoJson.width, 4);
    assert.equal(infoJson.height, 3);
  } finally {
    await client.close();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
