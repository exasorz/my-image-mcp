import sharp from 'sharp';
import { z } from 'zod';
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_IMAGE_DIMENSION = 10_000;
export const MAX_OPERATIONS = 20;
const dimension = z.number().int().min(1).max(MAX_IMAGE_DIMENSION);
const offset = z.number().int().min(0).max(MAX_IMAGE_DIMENSION);
const colour = z.string().min(1).max(128);
const finite = z.number().finite();
const base = { background: colour.optional() };
export const operationSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('resize'), width: dimension.optional(), height: dimension.optional(), fit: z.enum(['cover', 'contain', 'fill', 'inside', 'outside']).optional(), position: z.enum(['centre', 'center', 'north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'entropy', 'attention']).optional(), ...base, withoutEnlargement: z.boolean().optional(), kernel: z.enum(['nearest', 'linear', 'cubic', 'mitchell', 'lanczos2', 'lanczos3', 'mks2013', 'mks2021']).optional() }).strict(),
    z.object({ type: z.literal('extract'), left: offset, top: offset, width: dimension, height: dimension }).strict(),
    z.object({ type: z.literal('rotate'), angle: finite.min(-360).max(360), ...base }).strict(),
    z.object({ type: z.literal('flip') }).strict(),
    z.object({ type: z.literal('flop') }).strict(),
    z.object({ type: z.literal('blur'), sigma: finite.min(0.3).max(1000) }).strict(),
    z.object({ type: z.literal('sharpen'), sigma: finite.min(0.000001).max(10).optional(), m1: finite.min(0).max(1_000_000).optional(), m2: finite.min(0).max(1_000_000).optional(), x1: finite.min(0).max(1_000_000).optional(), y1: finite.min(0).max(1_000_000).optional() }).strict(),
    z.object({ type: z.literal('grayscale') }).strict(),
    z.object({ type: z.literal('modulate'), brightness: finite.min(0).max(100).optional(), saturation: finite.min(0).max(100).optional(), hue: finite.int().min(-360).max(360).optional(), lightness: finite.min(-100).max(100).optional() }).strict(),
    z.object({ type: z.literal('extend'), top: offset.optional(), bottom: offset.optional(), left: offset.optional(), right: offset.optional(), ...base }).strict(),
    z.object({ type: z.literal('composite'), overlay: z.string().min(1).max(2048), top: z.number().int().min(-MAX_IMAGE_DIMENSION).max(MAX_IMAGE_DIMENSION), left: z.number().int().min(-MAX_IMAGE_DIMENSION).max(MAX_IMAGE_DIMENSION), blend: z.enum(['clear', 'source', 'over', 'in', 'out', 'atop', 'dest', 'dest-over', 'dest-in', 'dest-out', 'dest-atop', 'xor', 'add', 'saturate', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'colour-dodge', 'color-burn', 'colour-burn', 'hard-light', 'soft-light', 'difference', 'exclusion']).optional(), opacity: finite.min(0).max(1).optional() }).strict(),
    z.object({ type: z.literal('trim'), ...base, threshold: finite.min(0).max(255).optional() }).strict(),
    z.object({ type: z.literal('autoOrient') }).strict(),
]);
export const operationsSchema = z.array(operationSchema).max(MAX_OPERATIONS).superRefine((operations, ctx) => {
    operations.forEach((operation, index) => {
        if (operation.type === 'resize' && operation.width === undefined && operation.height === undefined) {
            ctx.addIssue({ code: 'custom', path: [index], message: 'resize requires width or height' });
        }
        if (operation.type === 'sharpen' && operation.y1 !== undefined) {
            ctx.addIssue({ code: 'custom', path: [index, 'y1'], message: 'sharp does not support sharpen y1' });
        }
    });
});
export const outputSchema = z.object({
    format: z.enum(['jpeg', 'png', 'webp', 'avif']).optional(),
    quality: z.number().int().min(1).max(100).optional(),
    compressionLevel: z.number().int().min(0).max(9).optional(),
    lossless: z.boolean().optional(),
    effort: z.number().int().min(0).max(9).optional(),
    progressive: z.boolean().optional(),
}).strict();
function inputBuffer(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
        throw new Error(`Image must contain 1 to ${MAX_IMAGE_BYTES} bytes`);
    }
    return Buffer.from(bytes);
}
function checkDimensions(width, height) {
    if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) {
        throw new Error('Image dimensions exceed resource limits');
    }
}
async function inspect(input) {
    const metadata = await sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' }).metadata();
    if (!metadata.width || !metadata.height || !metadata.format)
        throw new Error('Image dimensions or format unavailable');
    checkDimensions(metadata.width, metadata.height);
    if ((metadata.pages ?? 1) > 1)
        throw new Error('Animated or multi-page images are not supported');
    return metadata;
}
export async function getImageInfo(bytes) {
    const input = inputBuffer(bytes);
    const info = await inspect(input);
    return { format: info.format, width: info.width, height: info.height, bytes: input.length, space: info.space, channels: info.channels, hasAlpha: info.hasAlpha, ...(info.orientation === undefined ? {} : { orientation: info.orientation }), ...(info.pages === undefined ? {} : { pages: info.pages }) };
}
function inputFormat(metadata) {
    if (metadata.format === 'jpeg' || metadata.format === 'png' || metadata.format === 'webp')
        return metadata.format;
    if (metadata.format === 'heif' && metadata.compression === 'av1')
        return 'avif';
    throw new Error('Input format cannot be preserved; specify an output format');
}
function validateOutput(output, format) {
    if (output.compressionLevel !== undefined && format !== 'png')
        throw new Error('compressionLevel is only supported for png');
    if (output.lossless !== undefined && format !== 'webp' && format !== 'avif')
        throw new Error('lossless is only supported for webp or avif');
    if (output.effort !== undefined && format === 'jpeg')
        throw new Error('effort is not supported for jpeg');
    if (output.effort !== undefined && format === 'png' && output.effort < 1)
        throw new Error('png effort must be between 1 and 9');
    if (output.effort !== undefined && format === 'webp' && output.effort > 6)
        throw new Error('webp effort must be between 0 and 6');
    if (output.progressive !== undefined && format !== 'jpeg' && format !== 'png')
        throw new Error('progressive is only supported for jpeg or png');
}
function checkOperationBounds(op, width, height) {
    if (op.type === 'extract') {
        if (op.left + op.width > width || op.top + op.height > height)
            throw new Error('Extract area is outside the image');
    }
    else if (op.type === 'extend') {
        checkDimensions(width + (op.left ?? 0) + (op.right ?? 0), height + (op.top ?? 0) + (op.bottom ?? 0));
    }
    else if (op.type === 'resize') {
        const w = op.width;
        const h = op.height;
        if (w && h && (op.fit ?? 'cover') !== 'inside' && op.fit !== 'outside') {
            checkDimensions(w, h);
        }
        else {
            let scale = w && h ? (op.fit === 'outside' ? Math.max(w / width, h / height) : Math.min(w / width, h / height)) : w ? w / width : h / height;
            if (op.withoutEnlargement)
                scale = Math.min(scale, 1);
            checkDimensions(Math.max(1, Math.ceil(width * scale)), Math.max(1, Math.ceil(height * scale)));
        }
    }
    else if (op.type === 'rotate') {
        const angle = ((op.angle % 360) + 360) % 360;
        if (angle === 90 || angle === 270)
            checkDimensions(height, width);
        else if (angle !== 0 && angle !== 180) {
            const radians = angle * Math.PI / 180;
            checkDimensions(Math.ceil(Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians))), Math.ceil(Math.abs(height * Math.cos(radians)) + Math.abs(width * Math.sin(radians))));
        }
    }
}
export async function transformImage(bytes, operations, output, resolveOverlay) {
    const ops = operationsSchema.parse(operations);
    const options = outputSchema.parse(output ?? {});
    let data = inputBuffer(bytes);
    let metadata = await inspect(data);
    const format = options.format ?? inputFormat(metadata);
    validateOutput(options, format);
    for (const op of ops) {
        checkOperationBounds(op, metadata.width, metadata.height);
        let image = sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' });
        switch (op.type) {
            case 'resize':
                image = image.resize({ width: op.width, height: op.height, fit: op.fit, position: op.position, background: op.background, withoutEnlargement: op.withoutEnlargement, kernel: op.kernel });
                break;
            case 'extract':
                image = image.extract({ left: op.left, top: op.top, width: op.width, height: op.height });
                break;
            case 'rotate':
                image = image.rotate(op.angle, { background: op.background });
                break;
            case 'flip':
                image = image.flip();
                break;
            case 'flop':
                image = image.flop();
                break;
            case 'blur':
                image = image.blur(op.sigma);
                break;
            case 'sharpen':
                image = op.sigma === undefined && op.m1 === undefined && op.m2 === undefined && op.x1 === undefined ? image.sharpen() : image.sharpen({ sigma: op.sigma ?? 1, m1: op.m1, m2: op.m2, x1: op.x1 });
                break;
            case 'grayscale':
                image = image.grayscale();
                break;
            case 'modulate':
                image = image.modulate(Object.fromEntries(Object.entries({ brightness: op.brightness, saturation: op.saturation, hue: op.hue, lightness: op.lightness }).filter(([, value]) => value !== undefined)));
                break;
            case 'extend':
                image = image.extend({ top: op.top ?? 0, bottom: op.bottom ?? 0, left: op.left ?? 0, right: op.right ?? 0, background: op.background });
                break;
            case 'trim':
                image = image.trim({ background: op.background, threshold: op.threshold });
                break;
            case 'autoOrient':
                image = image.autoOrient();
                break;
            case 'composite': {
                if (!resolveOverlay)
                    throw new Error('A composite overlay resolver is required');
                let overlay = inputBuffer(await resolveOverlay(op.overlay));
                const overlayMetadata = await inspect(overlay);
                if (op.left + overlayMetadata.width > metadata.width || op.top + overlayMetadata.height > metadata.height)
                    throw new Error('Composite overlay is outside the image');
                if (op.opacity !== undefined && op.opacity !== 1) {
                    overlay = await sharp(await sharp(overlay, { limitInputPixels: MAX_IMAGE_PIXELS }).toColourspace('srgb').ensureAlpha().raw().toBuffer(), { raw: { width: overlayMetadata.width, height: overlayMetadata.height, channels: 4 } }).linear([1, 1, 1, op.opacity], [0, 0, 0, 0]).png().toBuffer();
                }
                image = image.composite([{ input: overlay, top: op.top, left: op.left, blend: op.blend, limitInputPixels: MAX_IMAGE_PIXELS }]);
                break;
            }
        }
        data = await image.keepMetadata().png().toBuffer();
        if (data.length > MAX_IMAGE_BYTES)
            throw new Error('Intermediate image exceeds byte limit');
        metadata = await inspect(data);
    }
    const image = sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' });
    const { format: _format, ...encoderOptions } = options;
    const result = await image.toFormat(format, encoderOptions).toBuffer({ resolveWithObject: true });
    checkDimensions(result.info.width, result.info.height);
    if (result.data.length > MAX_IMAGE_BYTES)
        throw new Error('Output image exceeds byte limit');
    return { data: result.data, format, width: result.info.width, height: result.info.height, bytes: result.data.length };
}
//# sourceMappingURL=operations.js.map