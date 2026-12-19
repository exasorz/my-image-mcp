import { loadEnvFile } from 'node:process';

export interface Config {
  imageApiBaseUrl: string;
  imageApiKey: string;
  imageModel: string;
  uploadBaseUrl: string;
  uploadApiKey: string;
  uploadPath: string;
  showPath: string;
  imageApiTimeoutMs: number;
  uploadTimeoutMs: number;
  maxDownloadBytes: number;
  imageApiResponseFormat?: string;
}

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

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    imageApiBaseUrl: url(required(env, 'IMAGE_API_BASE_URL'), 'IMAGE_API_BASE_URL'),
    imageApiKey: required(env, 'IMAGE_API_KEY'),
    imageModel: required(env, 'IMAGE_MODEL'),
    uploadBaseUrl: url(required(env, 'UPLOAD_BASE_URL'), 'UPLOAD_BASE_URL'),
    uploadApiKey: required(env, 'UPLOAD_API_KEY'),
    uploadPath: endpointPath(env.UPLOAD_PATH || '/upload'),
    showPath: endpointPath(env.SHOW_PATH || '/show'),
    imageApiTimeoutMs: positiveInt(env.IMAGE_API_TIMEOUT_MS, 180000, 'IMAGE_API_TIMEOUT_MS'),
    uploadTimeoutMs: positiveInt(env.UPLOAD_TIMEOUT_MS, 60000, 'UPLOAD_TIMEOUT_MS'),
    maxDownloadBytes: positiveInt(env.MAX_DOWNLOAD_BYTES, 26214400, 'MAX_DOWNLOAD_BYTES'),
    imageApiResponseFormat: env.IMAGE_API_RESPONSE_FORMAT || undefined,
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
