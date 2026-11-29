// Titles and descriptions for uploaded win scenes. The Worker asks the
// configured vision model once per new picture. If the provider or key is
// missing, or the call fails, the caller keeps the file and uses the
// filename fallback. The API key is never written into a scene or a response.

export const CAPTION_TIMEOUT_MS = 8000;
export const CAPTION_BUDGET_MS = 20000;
export const CAPTION_CONCURRENCY = 3;

export const DEFAULT_MODELS = {
  gemini: 'gemini-3.5-flash',
  groq: 'qwen/qwen3.8-27b',
};

const PROMPT = [
  'Look at this picture and write a short title and a short description for a puzzle-game win scene.',
  'Describe only what is visible. Do not mention a file name, pixel size, or that a model wrote this.',
  'The title is at most 60 characters. The description is one or two sentences, between 10 and 280 characters.',
  'Reply with JSON only, in this shape: {"title":"...","description":"..."}',
].join(' ');

export function captionSettings(env) {
  const provider = String(env?.SCENE_CAPTION_PROVIDER || '').trim().toLowerCase();
  const apiKey = typeof env?.SCENE_CAPTION_API_KEY === 'string' ? env.SCENE_CAPTION_API_KEY.trim() : '';
  if ((provider !== 'gemini' && provider !== 'groq') || !apiKey) return null;
  return { provider, apiKey, model: modelName(provider, env?.SCENE_CAPTION_MODEL) };
}

export function parseCaption(text) {
  let raw = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let data;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const title = cleanTitle(data.title || data.name);
  const description = cleanDescription(data.description || data.alt);
  if (!title || !description) return null;
  return { title, description };
}

export function captionRequest(settings, image) {
  const mime = image.mime || 'image/jpeg';
  const data = bytesToBase64(image.bytes);
  if (settings.provider === 'groq') {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      init: {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: settings.model,
          temperature: 0.4,
          max_completion_tokens: 512,
          response_format: { type: 'json_object' },
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
            ],
          }],
        }),
      },
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`,
    init: {
      method: 'POST',
      headers: {
        'x-goog-api-key': settings.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data } }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 512, responseMimeType: 'application/json' },
      }),
    },
  };
}

export function captionText(provider, body) {
  if (provider === 'groq') {
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('\n');
    return '';
  }
  const parts = body?.candidates?.[0]?.content?.parts || [];
  return parts.filter(part => part && !part.thought && typeof part.text === 'string').map(part => part.text).join('\n');
}

/** One caption per job, in order. Missing config or a failed call uses the job's fallback. */
export async function captionImages(env, jobs) {
  const settings = captionSettings(env);
  if (!settings || !jobs.length) return jobs.map(fallbackCaption);
  const fetchImpl = typeof env.SCENE_CAPTION_FETCH === 'function' ? env.SCENE_CAPTION_FETCH : globalThis.fetch.bind(globalThis);
  const deadline = Date.now() + CAPTION_BUDGET_MS;
  const results = jobs.map(fallbackCaption);
  let cursor = 0;
  async function run() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= jobs.length) return;
      if (Date.now() >= deadline) continue;
      results[index] = await captionJob(settings, jobs[index], fetchImpl);
    }
  }
  const workers = Math.min(CAPTION_CONCURRENCY, jobs.length);
  await Promise.all(Array.from({ length: workers }, () => run()));
  return results;
}

async function captionJob(settings, job, fetchImpl) {
  try {
    const req = captionRequest(settings, job);
    const res = await fetchImpl(req.url, { ...req.init, signal: AbortSignal.timeout(CAPTION_TIMEOUT_MS) });
    if (!res || !res.ok) return fallbackCaption(job);
    const parsed = parseCaption(captionText(settings.provider, await res.json()));
    return parsed || fallbackCaption(job);
  } catch {
    return fallbackCaption(job);
  }
}

function fallbackCaption(job) {
  return { title: job.fallbackTitle, description: job.fallbackAlt };
}

function modelName(provider, override) {
  const name = typeof override === 'string' ? override.trim() : '';
  if (/^[A-Za-z0-9._/-]{1,80}$/.test(name)) return name;
  return DEFAULT_MODELS[provider];
}

function cleanTitle(value) {
  const text = cleanText(value).slice(0, 80);
  return text.length >= 2 ? text : '';
}

function cleanDescription(value) {
  const text = cleanText(value).slice(0, 300);
  return text.length >= 10 ? text : '';
}

function cleanText(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function bytesToBase64(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u.length; i += chunk) {
    bin += String.fromCharCode(...u.subarray(i, i + chunk));
  }
  return btoa(bin);
}
