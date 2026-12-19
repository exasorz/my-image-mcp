function nonEmpty(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
function endpoint(config, action) {
    if (!nonEmpty(config.baseUrl) || !nonEmpty(config.apiKey) || !nonEmpty(config.model) ||
        !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs <= 0 || config.timeoutMs > 2_147_483_647 ||
        (config.responseFormat !== undefined && !nonEmpty(config.responseFormat))) {
        throw new Error('Invalid image API configuration');
    }
    let url;
    try {
        url = new URL(config.baseUrl);
    }
    catch {
        throw new Error('Invalid image API base URL');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error('Invalid image API base URL');
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/images/${action}`;
    return url.toString();
}
function requestFields(config, options) {
    if (!options || !nonEmpty(options.prompt))
        throw new Error('Prompt must be a non-empty string');
    const fields = { model: config.model, prompt: options.prompt };
    for (const key of ['model', 'size', 'quality', 'background', 'output_format']) {
        const value = options[key];
        if (value !== undefined) {
            if (!nonEmpty(value))
                throw new Error(`Invalid image option: ${key}`);
            fields[key] = value;
        }
    }
    if (options.n !== undefined) {
        if (!Number.isInteger(options.n) || options.n < 1 || options.n > 4) {
            throw new Error('Image count must be an integer from 1 to 4');
        }
        fields.n = options.n;
    }
    if (config.responseFormat !== undefined)
        fields.response_format = config.responseFormat;
    return fields;
}
function appendImage(form, field, input) {
    if (!input || !(input.data instanceof Uint8Array) || input.data.byteLength === 0 ||
        !nonEmpty(input.filename) || !nonEmpty(input.contentType) ||
        !/^image\/[a-z0-9.+-]+$/i.test(input.contentType)) {
        throw new Error(`Invalid ${field} input`);
    }
    form.append(field, new Blob([Uint8Array.from(input.data)], { type: input.contentType }), input.filename);
}
function parseImages(value) {
    if (!value || typeof value !== 'object' || !('data' in value) || !Array.isArray(value.data) || value.data.length === 0) {
        throw new Error('Image API returned an invalid response: expected non-empty data with b64_json');
    }
    return value.data.map((item) => {
        if (!item || typeof item !== 'object' || !('b64_json' in item) || typeof item.b64_json !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.b64_json) ||
            item.b64_json.length === 0) {
            throw new Error('Image API returned an invalid response: expected valid b64_json');
        }
        const bytes = Buffer.from(item.b64_json, 'base64');
        if (bytes.length === 0 || bytes.toString('base64') !== item.b64_json) {
            throw new Error('Image API returned an invalid response: expected valid b64_json');
        }
        return bytes;
    });
}
async function send(config, url, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
        let response;
        try {
            response = await (config.fetch ?? fetch)(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.apiKey}`,
                    ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
                },
                body,
                redirect: 'manual',
                signal: controller.signal,
            });
        }
        catch {
            if (controller.signal.aborted)
                throw new Error('Image API request timed out');
            throw new Error('Image API request failed');
        }
        if (!response.ok)
            throw new Error(`Image API request failed (HTTP ${response.status})`);
        let result;
        try {
            result = await response.json();
        }
        catch {
            if (controller.signal.aborted)
                throw new Error('Image API request timed out');
            throw new Error('Image API returned invalid JSON');
        }
        return parseImages(result);
    }
    finally {
        clearTimeout(timer);
    }
}
export function generateImage(config, options) {
    const url = endpoint(config, 'generations');
    return send(config, url, JSON.stringify(requestFields(config, options)));
}
export function editImage(config, options) {
    const url = endpoint(config, 'edits');
    const fields = requestFields(config, options);
    const form = new FormData();
    for (const [key, value] of Object.entries(fields))
        form.append(key, String(value));
    appendImage(form, 'image', options.image);
    if (options.mask !== undefined)
        appendImage(form, 'mask', options.mask);
    return send(config, url, form);
}
//# sourceMappingURL=imageApi.js.map