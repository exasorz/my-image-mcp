#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { editImage, generateImage } from './imageApi.js';
import { getImageInfo, operationsSchema, outputSchema, transformImage } from './operations.js';
import { guideImagePrompt, guideImagePromptInputShape } from './promptGuide.js';
import { ImmichUploader, Uploader } from './uploader.js';
const optionalPromptOptions = {
    model: z.string().min(1).optional(),
    size: z.string().min(1).optional(),
    quality: z.string().min(1).optional(),
    background: z.string().min(1).optional(),
    output_format: z.string().min(1).optional(),
    n: z.number().int().min(1).max(4).optional().describe('生成する画像の枚数。指定する場合は1〜4の整数。0は指定できません。通常は省略するか1を指定してください。省略時は画像API側の既定値が使われます。'),
};
function toolError(error) {
    const message = error instanceof Error ? error.message : '画像処理に失敗しました';
    return { content: [{ type: 'text', text: message.replace(/\b(?:sk|key|token)-[A-Za-z0-9_-]{12,}\b/gi, '[REDACTED]') }], isError: true };
}
function textResult(value) {
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}
export function createServer({ uploader, imageApi }) {
    const server = new McpServer({ name: 'my-image-mcp', version: '1.0.0' });
    server.registerTool('generate_image', {
        title: 'Generate image',
        description: 'OpenAI互換画像 API で画像を生成し、アップローダーに保存して URL を返します。prompt は英語で指定することを推奨します。あいまいな指示からプロンプトを詳細化する場合は guide_image_prompt を使用してください。',
        inputSchema: { prompt: z.string().min(1).max(32_000), ...optionalPromptOptions },
    }, async ({ prompt, ...options }) => {
        try {
            const images = await generateImage(imageApi, { prompt, ...options });
            const urls = [];
            for (const image of images)
                urls.push(await uploader.upload(image));
            return textResult({ urls });
        }
        catch (error) {
            return toolError(error);
        }
    });
    server.registerTool('edit_image', {
        title: 'Edit image',
        description: 'アップロード済み画像を OpenAI互換画像 API で編集し、アップローダーに保存して URL を返します。image と mask には設定済みアップローダーの URL またはファイル名を指定します。',
        inputSchema: { image: z.string().min(1).max(2048), prompt: z.string().min(1).max(32_000), mask: z.string().min(1).max(2048).optional(), ...optionalPromptOptions },
    }, async ({ image, prompt, mask, ...options }) => {
        try {
            const original = await uploader.download(image);
            const maskImage = mask ? await uploader.download(mask) : undefined;
            const images = await editImage(imageApi, {
                image: { data: original.data, filename: original.filename, contentType: original.contentType },
                ...(maskImage ? { mask: { data: maskImage.data, filename: maskImage.filename, contentType: maskImage.contentType } } : {}),
                prompt, ...options,
            });
            const urls = [];
            for (const result of images)
                urls.push(await uploader.upload(result));
            return textResult({ urls });
        }
        catch (error) {
            return toolError(error);
        }
    });
    server.registerTool('transform_image', {
        title: 'Transform image',
        description: 'アップロード済み画像に、引数で指定された sharp の許可済み操作を順番に適用してアップロードします。サーバー内で AI による処理決定は行いません。',
        inputSchema: { image: z.string().min(1).max(2048), operations: operationsSchema, output: outputSchema.optional() },
    }, async ({ image, operations, output }) => {
        try {
            const original = await uploader.download(image);
            const result = await transformImage(original.data, operations, output, async (reference) => (await uploader.download(reference)).data);
            const url = await uploader.upload(result.data);
            return textResult({ url, format: result.format, width: result.width, height: result.height, bytes: result.bytes });
        }
        catch (error) {
            return toolError(error);
        }
    });
    server.registerTool('get_image_info', {
        title: 'Get image info',
        description: 'アップロード済み画像の sharp メタデータを返します。image は設定済みアップローダーの URL またはファイル名です。',
        inputSchema: { image: z.string().min(1).max(2048) },
    }, async ({ image }) => {
        try {
            const original = await uploader.download(image);
            return textResult(await getImageInfo(original.data));
        }
        catch (error) {
            return toolError(error);
        }
    });
    server.registerTool('guide_image_prompt', {
        title: 'Prompt creation guide',
        description: 'あいまいな画像作成指示を詳細化するためのプロンプト作成ガイドです。ユーザーが明示した項目のみを設定し、未指定項目は省略して呼び出してください（AIが勝手に「おまかせ」を設定してはいけません）。不足項目はユーザーへ「おまかせでいいですか？」「XXXXとYYYYYのどちらがいいですか？」のように提案・確認し、不明点がなくなるまで繰り返し呼び出します。',
        inputSchema: guideImagePromptInputShape,
    }, async (input) => {
        try {
            return textResult(guideImagePrompt(input));
        }
        catch (error) {
            return toolError(error);
        }
    });
    return server;
}
export function dependencies(config) {
    return {
        uploader: config.uploaderType === 'immich' ? new ImmichUploader(config) : new Uploader(config),
        imageApi: {
            baseUrl: config.imageApiBaseUrl,
            apiKey: config.imageApiKey,
            model: config.imageModel,
            timeoutMs: config.imageApiTimeoutMs,
            ...(config.imageApiResponseFormat ? { responseFormat: config.imageApiResponseFormat } : {}),
        },
    };
}
async function main() {
    const server = createServer(dependencies(loadConfig()));
    await server.connect(new StdioServerTransport());
}
main().catch(error => {
    console.error(error instanceof Error ? error.message : 'MCP サーバーの起動に失敗しました');
    process.exitCode = 1;
});
//# sourceMappingURL=index.js.map