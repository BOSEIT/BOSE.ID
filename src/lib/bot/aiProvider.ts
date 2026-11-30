/**
 * Shared provider wrapper untuk panggilan LLM (Groq 120B / Qwen3 / OSS-20B + Gemini Flash fallback).
 * Mengaktifkan JSON mode & reasoning_effort: 'low' agar model penalaran tidak kehabisan
 * budget token sebelum menghasilkan JSON utuh (mencegah fallback ke regex statis).
 */

export function getGroqKey(): string {
  return String(process.env.GROQ_API_KEY || process.env.grock_api_key || '').trim();
}

export function getGeminiKey(): string {
  return String(process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || process.env.gemini || '').trim();
}

export function hasAiProviderConfigured(): boolean {
  return Boolean(getGroqKey() || getGeminiKey());
}

export function extractJsonObject<T = Record<string, unknown>>(raw: string): T | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as T;
  } catch {
    return null;
  }
}

export interface AiJsonCallOptions {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}

async function callGroqRaw(
  systemPrompt: string,
  userPrompt: string,
  model: string,
  opts: Required<AiJsonCallOptions>
): Promise<string | null> {
  const apiKey = getGroqKey();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const isReasoning = model.startsWith('openai/gpt-oss') || model.startsWith('qwen/');
    const payload: Record<string, unknown> = {
      model,
      temperature: opts.temperature,
      max_tokens: opts.maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (opts.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }
    if (model.startsWith('openai/gpt-oss')) {
      payload.reasoning_effort = 'low';
    } else if (isReasoning && model.startsWith('qwen/')) {
      // qwen3 mendukung reasoning_effort di Groq bila tersedia; bila ditolak API akan retry di blok !res.ok
      payload.reasoning_effort = 'none';
    }

    let res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    // Jika parameter opsional (response_format / reasoning_effort) tidak didukung salah satu model, ulangi dengan payload standar
    if (res.status === 400) {
      const retryPayload = {
        model,
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
        messages: payload.messages,
      };
      res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(retryPayload),
      });
    }

    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return typeof content === 'string' && content.trim() ? content : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiRaw(
  systemPrompt: string,
  userPrompt: string,
  opts: Required<AiJsonCallOptions>
): Promise<string | null> {
  const apiKey = getGeminiKey();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: opts.temperature,
          maxOutputTokens: opts.maxTokens,
          ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return typeof text === 'string' && text.trim() ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function callAiJson<T>(
  systemPrompt: string,
  userPrompt: string,
  parseFn: (raw: string) => T | null = (raw) => extractJsonObject<T>(raw),
  options: AiJsonCallOptions = {}
): Promise<T | null> {
  if (!hasAiProviderConfigured()) return null;

  const opts: Required<AiJsonCallOptions> = {
    maxTokens: options.maxTokens ?? 900,
    temperature: options.temperature ?? 0.25,
    timeoutMs: options.timeoutMs ?? 12000,
    jsonMode: options.jsonMode ?? true,
  };

  // Prioritaskan gpt-oss-120b (pemahaman konteks paling tajam) lalu qwen3.8-27b & gpt-oss-20b
  for (const model of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) {
    const raw = await callGroqRaw(systemPrompt, userPrompt, model, opts);
    if (raw) {
      const parsed = parseFn(raw);
      if (parsed !== null) return parsed;
    }
  }

  const geminiRaw = await callGeminiRaw(systemPrompt, userPrompt, opts);
  if (geminiRaw) {
    const parsed = parseFn(geminiRaw);
    if (parsed !== null) return parsed;
  }

  return null;
}
