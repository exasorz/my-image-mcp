import sharp from 'sharp';
const extensions = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', tiff: 'tiff', avif: 'avif', heif: 'heif' };
export class Uploader {
    config;
    fetcher;
    constructor(config, fetcher = fetch) {
        this.config = config;
        this.fetcher = fetcher;
    }
    showPrefix() { return `${this.config.uploadBaseUrl}${this.config.showPath}/`; }
    filename(input) {
        let filename = input;
        if (input.includes('://')) {
            const prefix = this.showPrefix();
            if (!input.startsWith(prefix))
                throw new Error('画像 URL は設定済みアップローダーの参照 URL である必要があります');
            filename = input.slice(prefix.length);
        }
        if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename)) {
            throw new Error('画像ファイル名またはアップローダーの参照 URL が不正です');
        }
        return filename;
    }
    showUrl(filename) { return this.showPrefix() + this.filename(filename); }
    async download(input) {
        const filename = this.filename(input);
        const signal = AbortSignal.timeout(this.config.uploadTimeoutMs);
        const response = await this.fetcher(this.showUrl(filename), { redirect: 'manual', signal });
        if (!response.ok)
            throw new Error(`画像のダウンロードに失敗しました (HTTP ${response.status})`);
        const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
        if (!contentType?.startsWith('image/'))
            throw new Error('ダウンロードしたデータは画像ではありません');
        const length = response.headers.get('content-length');
        if (length && Number(length) > this.config.maxDownloadBytes)
            throw new Error('画像サイズが上限を超えています');
        if (!response.body)
            throw new Error('画像が空です');
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                size += value.byteLength;
                if (size > this.config.maxDownloadBytes) {
                    await reader.cancel();
                    throw new Error('画像サイズが上限を超えています');
                }
                chunks.push(value);
            }
        }
        finally {
            reader.releaseLock();
        }
        if (!size)
            throw new Error('画像が空です');
        const data = Buffer.concat(chunks);
        await this.detect(data);
        return { data, filename, contentType };
    }
    async detect(data) {
        if (!data.length || data.length > this.config.maxDownloadBytes)
            throw new Error('画像サイズが上限を超えているか、画像が空です');
        let metadata;
        try {
            metadata = await sharp(data, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata();
        }
        catch {
            throw new Error('画像の形式を認識できません');
        }
        const format = metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format;
        const extension = format && extensions[format];
        if (!extension)
            throw new Error('サポートされない画像形式です');
        return { extension, contentType: `image/${extension === 'jpg' ? 'jpeg' : extension}` };
    }
    async upload(data) {
        const { extension, contentType } = await this.detect(data);
        const form = new FormData();
        form.set('file', new Blob([new Uint8Array(data)], { type: contentType }), `image.${extension}`);
        const response = await this.fetcher(`${this.config.uploadBaseUrl}${this.config.uploadPath}`, {
            method: 'POST', headers: { Authorization: `Bearer ${this.config.uploadApiKey}` }, body: form,
            redirect: 'manual', signal: AbortSignal.timeout(this.config.uploadTimeoutMs),
        });
        if (!response.ok)
            throw new Error(`画像のアップロードに失敗しました (HTTP ${response.status})`);
        let result;
        try {
            result = await response.json();
        }
        catch {
            throw new Error('アップロード API の応答が不正です');
        }
        if (!result || typeof result !== 'object' || !('filename' in result) || typeof result.filename !== 'string') {
            throw new Error('アップロード API のファイル名が不正です');
        }
        return this.showUrl(result.filename);
    }
}
//# sourceMappingURL=uploader.js.map