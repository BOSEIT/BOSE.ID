/**
 * Shared provider wrapper untuk panggilan LLM ringan (Groq primary + Gemini Flash fallback).
 * Dipakai oleh serviceAiAgent & area-manager API agar konfigurasi key, timeout,
 * dan fallback model terpusat di satu tempat.
 */

export function getGroqKey(): string {
  return String(process.env.GROQ_API_KEY || process.env.grock_api_key || '').trim();
}

export function getGeminiKey(): string {
  return String(process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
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
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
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
        generationConfig: { temperature: opts.temperature, maxOutputTokens: opts.maxTokens },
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
    maxTokens: options.maxTokens ?? 480,
    temperature: options.temperature ?? 0.2,
    timeoutMs: options.timeoutMs ?? 9000,
  };

  for (const model of ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) {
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
