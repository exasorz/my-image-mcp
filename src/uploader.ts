import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Metadata } from 'sharp';
import type { ImmichUploaderConfig, ProprietaryUploaderConfig } from './config.ts';

const extensions: Record<string, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', tiff: 'tiff', avif: 'avif', heif: 'heif' };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImageData { data: Buffer; filename: string; contentType: string }

export interface ImageUploader {
  upload(data: Buffer): Promise<string>;
  download(input: string): Promise<ImageData>;
}

type ProprietaryConfig = Pick<ProprietaryUploaderConfig, 'uploadBaseUrl' | 'uploadApiKey' | 'uploadPath' | 'showPath'> & {
  uploadTimeoutMs: number;
  maxDownloadBytes: number;
};

type ImmichConfig = Pick<ImmichUploaderConfig, 'immichUrl' | 'immichApiKey' | 'immichAlbumId'> & {
  uploadTimeoutMs: number;
  maxDownloadBytes: number;
};

export async function detectImageFormat(data: Buffer, maxDownloadBytes: number): Promise<{ extension: string; contentType: string }> {
  if (!data.length || data.length > maxDownloadBytes) throw new Error('画像サイズが上限を超えているか、画像が空です');
  let metadata: Metadata;
  try { metadata = await sharp(data, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata(); }
  catch { throw new Error('画像の形式を認識できません'); }
  const format = metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format;
  const extension = format && extensions[format];
  if (!extension) throw new Error('サポートされない画像形式です');
  return { extension, contentType: `image/${extension === 'jpg' ? 'jpeg' : extension}` };
}

async function readImageResponse(response: Response, maxDownloadBytes: number): Promise<{ data: Buffer; contentType: string; detected: { extension: string; contentType: string } }> {
  if (!response.ok) throw new Error(`画像のダウンロードに失敗しました (HTTP ${response.status})`);
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (!contentType?.startsWith('image/')) throw new Error('ダウンロードしたデータは画像ではありません');
  const length = response.headers.get('content-length');
  if (length && Number(length) > maxDownloadBytes) throw new Error('画像サイズが上限を超えています');
  if (!response.body) throw new Error('画像が空です');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxDownloadBytes) {
        await reader.cancel();
        throw new Error('画像サイズが上限を超えています');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new Error('画像が空です');
  const data = Buffer.concat(chunks);
  const detected = await detectImageFormat(data, maxDownloadBytes);
  return { data, contentType, detected };
}

export class Uploader implements ImageUploader {
  private readonly config: ProprietaryConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: ProprietaryConfig, fetcher: typeof fetch = fetch) {
    this.config = config;
    this.fetcher = fetcher;
  }

  private showPrefix(): string { return `${this.config.uploadBaseUrl}${this.config.showPath}/`; }

  filename(input: string): string {
    let filename = input;
    if (input.includes('://')) {
      const prefix = this.showPrefix();
      if (!input.startsWith(prefix)) throw new Error('画像 URL は設定済みアップローダーの参照 URL である必要があります');
      filename = input.slice(prefix.length);
    }
    if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename)) {
      throw new Error('画像ファイル名またはアップローダーの参照 URL が不正です');
    }
    return filename;
  }

  showUrl(filename: string): string { return this.showPrefix() + this.filename(filename); }

  async download(input: string): Promise<ImageData> {
    const filename = this.filename(input);
    const signal = AbortSignal.timeout(this.config.uploadTimeoutMs);
    const response = await this.fetcher(this.showUrl(filename), { redirect: 'manual', signal });
    const { data, contentType } = await readImageResponse(response, this.config.maxDownloadBytes);
    return { data, filename, contentType };
  }

  detect(data: Buffer): Promise<{ extension: string; contentType: string }> {
    return detectImageFormat(data, this.config.maxDownloadBytes);
  }

  async upload(data: Buffer): Promise<string> {
    const { extension, contentType } = await this.detect(data);
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(data)], { type: contentType }), `image.${extension}`);
    const response = await this.fetcher(`${this.config.uploadBaseUrl}${this.config.uploadPath}`, {
      method: 'POST', headers: { Authorization: `Bearer ${this.config.uploadApiKey}` }, body: form,
      redirect: 'manual', signal: AbortSignal.timeout(this.config.uploadTimeoutMs),
    });
    if (!response.ok) throw new Error(`画像のアップロードに失敗しました (HTTP ${response.status})`);
    let result: unknown;
    try { result = await response.json(); } catch { throw new Error('アップロード API の応答が不正です'); }
    if (!result || typeof result !== 'object' || !('filename' in result) || typeof result.filename !== 'string') {
      throw new Error('アップロード API のファイル名が不正です');
    }
    return this.showUrl(result.filename);
  }
}

export class ImmichUploader implements ImageUploader {
  private readonly config: ImmichConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: ImmichConfig, fetcher: typeof fetch = fetch) {
    this.config = config;
    this.fetcher = fetcher;
  }

  assetId(input: string): string {
    let id = input.trim();
    if (id.includes('://')) {
      const photosPrefix = `${this.config.immichUrl}/photos/`;
      const originalPrefix = `${this.config.immichUrl}/api/assets/`;
      if (id.startsWith(photosPrefix)) {
        id = id.slice(photosPrefix.length);
      } else if (id.startsWith(originalPrefix) && id.endsWith('/original')) {
        id = id.slice(originalPrefix.length, -'/original'.length);
      } else {
        throw new Error('画像 URL は設定済み Immich の参照 URL である必要があります');
      }
    }
    if (!UUID_PATTERN.test(id)) {
      throw new Error('Immich アセット ID または参照 URL が不正です');
    }
    return id;
  }

  showUrl(id: string): string {
    return `${this.config.immichUrl}/photos/${this.assetId(id)}`;
  }

  async download(input: string): Promise<ImageData> {
    const id = this.assetId(input);
    const signal = AbortSignal.timeout(this.config.uploadTimeoutMs);
    const response = await this.fetcher(`${this.config.immichUrl}/api/assets/${id}/original`, {
      headers: { 'x-api-key': this.config.immichApiKey },
      redirect: 'manual',
      signal,
    });
    const { data, contentType, detected } = await readImageResponse(response, this.config.maxDownloadBytes);
    return { data, filename: `${id}.${detected.extension}`, contentType };
  }

  async upload(data: Buffer): Promise<string> {
    const { extension, contentType } = await detectImageFormat(data, this.config.maxDownloadBytes);
    const now = new Date().toISOString();
    const form = new FormData();
    form.set('deviceAssetId', `my-image-mcp-${randomUUID()}`);
    form.set('deviceId', 'my-image-mcp');
    form.set('fileCreatedAt', now);
    form.set('fileModifiedAt', now);
    form.set('assetData', new Blob([new Uint8Array(data)], { type: contentType }), `image.${extension}`);

    const response = await this.fetcher(`${this.config.immichUrl}/api/assets`, {
      method: 'POST',
      headers: { 'x-api-key': this.config.immichApiKey },
      body: form,
      redirect: 'manual',
      signal: AbortSignal.timeout(this.config.uploadTimeoutMs),
    });
    if (!response.ok) throw new Error(`Immich へのアップロードに失敗しました (HTTP ${response.status})`);
    let result: unknown;
    try { result = await response.json(); } catch { throw new Error('Immich API の応答が不正です'); }
    if (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string' || !UUID_PATTERN.test(result.id)) {
      throw new Error('Immich API のアセット ID が不正です');
    }

    if (this.config.immichAlbumId) {
      const albumResponse = await this.fetcher(`${this.config.immichUrl}/api/albums/${this.config.immichAlbumId}/assets`, {
        method: 'PUT',
        headers: {
          'x-api-key': this.config.immichApiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ids: [result.id] }),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.config.uploadTimeoutMs),
      });
      if (!albumResponse.ok) {
        throw new Error(`Immich アルバムへの追加に失敗しました (HTTP ${albumResponse.status})`);
      }
    }

    return this.showUrl(result.id);
  }
}
