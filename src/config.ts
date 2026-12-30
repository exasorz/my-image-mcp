import { loadEnvFile } from 'node:process';

export type UploaderType = 'proprietary' | 'immich';

export interface BaseConfig {
  imageApiBaseUrl: string;
  imageApiKey: string;
  imageModel: string;
  imageApiTimeoutMs: number;
  uploadTimeoutMs: number;
  maxDownloadBytes: number;
  imageApiResponseFormat?: string;
}

export interface ProprietaryUploaderConfig {
  uploaderType: 'proprietary';
  uploadBaseUrl: string;
  uploadApiKey: string;
  uploadPath: string;
  showPath: string;
}

export interface ImmichUploaderConfig {
  uploaderType: 'immich';
  immichUrl: string;
  immichApiKey: string;
  immichAlbumId?: string;
}

export type Config = BaseConfig & (ProprietaryUploaderConfig | ImmichUploaderConfig);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`必須環境変数 ${key} が設定されていません`);
  return value;
}

function url(value: string, name: string): string {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error(`${name} は有効な URL である必要があります`); }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} は認証情報やクエリを含まない HTTP(S) URL である必要があります`);
  }
  return parsed.toString().replace(/\/$/, '');
}

function immichBaseUrl(value: string): string {
  return url(value, 'IMMICH_URL').replace(/\/api$/, '');
}

function endpointPath(value: string): string {
  if (!/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)$/.test(value)) {
    throw new Error('パスには / で区切った英数字、ハイフン、アンダースコアのみを使用してください');
  }
  return value;
}

function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || ((name === 'IMAGE_API_TIMEOUT_MS' || name === 'UPLOAD_TIMEOUT_MS') && Number(value) > 2_147_483_647)) {
    throw new Error(`${name} は正の整数である必要があります`);
  }
  return Number(value);
}

function uploaderType(value: string | undefined): UploaderType {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'proprietary') return 'proprietary';
  if (normalized === 'immich') return 'immich';
  throw new Error('UPLOADER_TYPE は proprietary または immich を指定してください');
}

function optionalUuid(value: string | undefined, name: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!UUID_PATTERN.test(trimmed)) {
    throw new Error(`${name} は有効な UUID である必要があります`);
  }
  return trimmed;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const base: BaseConfig = {
    imageApiBaseUrl: url(required(env, 'IMAGE_API_BASE_URL'), 'IMAGE_API_BASE_URL'),
    imageApiKey: required(env, 'IMAGE_API_KEY'),
    imageModel: required(env, 'IMAGE_MODEL'),
    imageApiTimeoutMs: positiveInt(env.IMAGE_API_TIMEOUT_MS, 180000, 'IMAGE_API_TIMEOUT_MS'),
    uploadTimeoutMs: positiveInt(env.UPLOAD_TIMEOUT_MS, 60000, 'UPLOAD_TIMEOUT_MS'),
    maxDownloadBytes: positiveInt(env.MAX_DOWNLOAD_BYTES, 26214400, 'MAX_DOWNLOAD_BYTES'),
    imageApiResponseFormat: env.IMAGE_API_RESPONSE_FORMAT || undefined,
  };

  const type = uploaderType(env.UPLOADER_TYPE);
  if (type === 'immich') {
    return {
      ...base,
      uploaderType: 'immich',
      immichUrl: immichBaseUrl(required(env, 'IMMICH_URL')),
      immichApiKey: required(env, 'IMMICH_API_KEY'),
      immichAlbumId: optionalUuid(env.IMMICH_ALBUM_ID, 'IMMICH_ALBUM_ID'),
    };
  }

  return {
    ...base,
    uploaderType: 'proprietary',
    uploadBaseUrl: url(required(env, 'UPLOAD_BASE_URL'), 'UPLOAD_BASE_URL'),
    uploadApiKey: required(env, 'UPLOAD_API_KEY'),
    uploadPath: endpointPath(env.UPLOAD_PATH || '/upload'),
    showPath: endpointPath(env.SHOW_PATH || '/show'),
  };
}

export function loadConfig(options: { envFile?: string } = {}): Config {
  const explicit = options.envFile ?? process.env.IMAGE_MCP_ENV_FILE;
  const envFile = explicit ?? '.env';
  try {
    loadEnvFile(envFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if (explicit) throw new Error(`環境変数ファイル ${envFile} が見つかりません`);
  }
  return readConfig();
}
