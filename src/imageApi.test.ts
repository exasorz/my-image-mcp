import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editImage, generateImage } from './imageApi.ts';
import type { ImageApiConfig } from './imageApi.ts';

const config: ImageApiConfig = {
  baseUrl: 'https://example.test/v1/',
  apiKey: 'secret-key',
  model: 'default-model',
  timeoutMs: 1000,
};

function mockFetch(fn: (url: string, init: RequestInit) => Response | Promise<Response>): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) => fn(String(url), init ?? {})) as typeof fetch;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

test('generation sends options and decodes every base64 image', async () => {
  const fetch = mockFetch((url, init) => {
    assert.equal(url, 'https://example.test/v1/images/generations');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.deepEqual(init.headers, { Authorization: 'Bearer secret-key', 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(init.body as string), {
      model: 'other', prompt: 'draw', size: '1024x1024', quality: 'high', background: 'transparent',
      output_format: 'png', n: 2, response_format: 'b64_json',
    });
    return json({ data: [{ b64_json: 'aGk=' }, { b64_json: 'AAEC' }] });
  });
  const result = await generateImage({ ...config, responseFormat: 'b64_json', fetch }, {
    prompt: 'draw', model: 'other', size: '1024x1024', quality: 'high', background: 'transparent', output_format: 'png', n: 2,
  });
  assert.deepEqual(result, [Buffer.from('hi'), Buffer.from([0, 1, 2])]);
});

test('default model is sent and response_format is omitted unless configured', async () => {
  const fetch = mockFetch((_url, init) => {
    assert.deepEqual(JSON.parse(init.body as string), { model: 'default-model', prompt: 'draw' });
    return json({ data: [{ b64_json: 'YQ==' }] });
  });
  assert.deepEqual(await generateImage({ ...config, fetch }, { prompt: 'draw' }), [Buffer.from('a')]);
});

test('edit sends multipart image, optional mask and string options without overriding content type', async () => {
  const fetch = mockFetch(async (url, init) => {
    assert.equal(url, 'https://example.test/v1/images/edits');
    assert.deepEqual(init.headers, { Authorization: 'Bearer secret-key' });
    assert.ok(init.body instanceof FormData);
    const form = init.body;
    assert.equal(form.get('model'), 'default-model');
    assert.equal(form.get('prompt'), 'edit');
    assert.equal(form.get('n'), '2');
    assert.equal(form.get('output_format'), 'webp');
    assert.equal(form.has('response_format'), false);
    const image = form.get('image');
    const mask = form.get('mask');
    assert.ok(image instanceof File);
    assert.ok(mask instanceof File);
    assert.equal(image.name, 'source.png');
    assert.equal(image.type, 'image/png');
    assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([1, 2]));
    assert.equal(mask.name, 'mask.png');
    assert.deepEqual(new Uint8Array(await mask.arrayBuffer()), new Uint8Array([3, 4]));
    return json({ data: [{ b64_json: 'YQ==' }] });
  });
  await editImage({ ...config, fetch }, {
    prompt: 'edit', n: 2, output_format: 'webp',
    image: { data: new Uint8Array([1, 2]), filename: 'source.png', contentType: 'image/png' },
    mask: { data: new Uint8Array([3, 4]), filename: 'mask.png', contentType: 'image/png' },
  });
});

test('edit without mask omits mask', async () => {
  const fetch = mockFetch((_url, init) => {
    assert.ok(init.body instanceof FormData);
    assert.equal(init.body.has('mask'), false);
    return json({ data: [{ b64_json: 'YQ==' }] });
  });
  await editImage({ ...config, fetch }, { prompt: 'edit', image: { data: Buffer.from('a'), filename: 'a.png', contentType: 'image/png' } });
});

test('rejects invalid input before sending', () => {
  const fetch = mockFetch(() => { throw new Error('unexpected request'); });
  for (const options of [{ prompt: '' }, { prompt: 'a', n: 0 }, { prompt: 'a', n: 5 }, { prompt: 'a', n: 1.5 }, { prompt: 'a', model: '' }]) {
    assert.throws(() => generateImage({ ...config, fetch }, options));
  }
  assert.throws(() => generateImage({ ...config, baseUrl: 'file:///foo', fetch }, { prompt: 'a' }));
  assert.throws(() => generateImage({ ...config, baseUrl: 'https://user:pass@example.test/v1', fetch }, { prompt: 'a' }));
  assert.throws(() => generateImage({ ...config, timeoutMs: 0, fetch }, { prompt: 'a' }));
  assert.throws(() => editImage({ ...config, fetch }, { prompt: 'a', image: { data: new Uint8Array(), filename: 'a.png', contentType: 'image/png' } }));
  assert.throws(() => editImage({ ...config, fetch }, { prompt: 'a', image: { data: Buffer.from('a'), filename: 'a', contentType: 'text/plain' } }));
});

test('rejects missing, URL-only, empty, malformed and noncanonical base64 results', async () => {
  for (const value of [{}, { data: [] }, { data: [{ url: 'https://example.test/a.png' }] }, { data: [{ b64_json: '' }] },
    { data: [{ b64_json: '!!!!' }] }, { data: [{ b64_json: 'YQ' }] }, { data: [{ b64_json: 'YR==' }] },
    { data: [{ b64_json: 'YQ==' }, { url: 'https://example.test/a.png' }] }]) {
    const fetch = mockFetch(() => json(value));
    await assert.rejects(generateImage({ ...config, fetch }, { prompt: 'a' }), /b64_json/);
  }
});

test('HTTP, network and JSON errors never expose secrets or response bodies', async () => {
  for (const fetch of [
    mockFetch(() => new Response('secret-key upstream details', { status: 401 })),
    mockFetch(() => { throw new Error('secret-key network details'); }),
    mockFetch(() => new Response('secret-key invalid json')),
    mockFetch(() => new Response('', { status: 302, headers: { location: 'https://other.test/' } })),
  ]) {
    await assert.rejects(generateImage({ ...config, fetch }, { prompt: 'a' }), (error: Error) => {
      assert.match(error.message, /Image API/);
      assert.doesNotMatch(error.message, /secret-key|details|other\.test/);
      return true;
    });
  }
});

test('timeout aborts the fetch and reports a safe error', async () => {
  const fetch = mockFetch((_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(new Error('secret-key')));
  }));
  await assert.rejects(generateImage({ ...config, timeoutMs: 10, fetch }, { prompt: 'a' }), /Image API request timed out/);
});
