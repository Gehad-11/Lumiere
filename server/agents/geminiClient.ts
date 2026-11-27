import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

let cachedBetaClient: GoogleGenAI | null = null;
let cachedBetaApiKey: string | null = null;

// Tracks per-model 429 quota cooldown timestamps (ms) so we don't repeatedly
// hit an exhausted model (e.g., 20 req/day free-tier cap on gemini-4-hydrogen)
// when a healthy fallback model (e.g., gemini-3.1-flash-lite) is available.
const modelQuotaCooldownUntil = new Map<string, number>();
let cooldownKeyFingerprint: string | null = null;

const DEFAULT_QUOTA_COOLDOWN_MS = 2 * 60_000; // 2 minutes for per-minute 429
const DAILY_QUOTA_COOLDOWN_MS = 15 * 60_000; // 15 minutes cap so key upgrades take effect promptly

function syncCooldownKey(apiKey: string | null): void {
  if (apiKey !== cooldownKeyFingerprint) {
    modelQuotaCooldownUntil.clear();
    cooldownKeyFingerprint = apiKey;
  }
}

export function clearGeminiModelCooldowns(): void {
  modelQuotaCooldownUntil.clear();
}

export function isModelInQuotaCooldown(model: string, nowMs = Date.now()): boolean {
  const until = modelQuotaCooldownUntil.get(model);
  if (!until) return false;
  if (nowMs >= until) {
    modelQuotaCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function parseQuotaCooldownMs(err: unknown): number {
  const info = parseGeminiError(err);
  const raw = `${info.status} ${info.message}`;

  // Detect Google RPC RetryInfo `retryDelay` (e.g. "83878s" or "45s")
  const retrySecMatch = raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retrySecMatch) {
    const secs = Number.parseFloat(retrySecMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(Math.max(Math.ceil(secs * 1000), 15_000), DAILY_QUOTA_COOLDOWN_MS);
    }
  }

  // Detect human-readable daily limit message (e.g. "PerDay" or "per day")
  if (/per\s*day|PerDay/i.test(raw)) {
    return DAILY_QUOTA_COOLDOWN_MS;
  }

  return DEFAULT_QUOTA_COOLDOWN_MS;
}

function markModelQuotaCooldown(model: string, err: unknown): void {
  const cooldownMs = parseQuotaCooldownMs(err);
  modelQuotaCooldownUntil.set(model, Date.now() + cooldownMs);
}

function readGeminiApiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    syncCooldownKey(null);
    return null;
  }
  syncCooldownKey(apiKey);
  return apiKey;
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = readGeminiApiKey();
  if (!apiKey) {
    return null;
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

/**
 * Returns a GoogleGenAI client configured for `v1beta`, required by
 * `gemini-3.5-transcribe` and `gemini-3.8-live` under `@google/genai >= 3.x`
 * (whose default API version is `v1`).
 */
export function getGeminiBetaClient(): GoogleGenAI | null {
  const apiKey = readGeminiApiKey();
  if (!apiKey) {
    return null;
  }
  if (!cachedBetaClient || cachedBetaApiKey !== apiKey) {
    cachedBetaClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedBetaApiKey = apiKey;
  }
  return cachedBetaClient;
}

interface ParsedGeminiError {
  code: number | null;
  status: string;
  message: string;
}

function extractRawErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === 'string') {
    return err;
  }
  if (err && typeof err === 'object') {
    const obj = err as {
      message?: unknown;
      reason?: unknown;
      error?: unknown;
      statusText?: unknown;
    };
    if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
      return obj.message;
    }
    if (obj.error instanceof Error && obj.error.message) {
      return obj.error.message;
    }
    if (obj.error && typeof obj.error === 'object') {
      const nested = obj.error as { message?: unknown };
      if (typeof nested.message === 'string' && nested.message.trim().length > 0) {
        return nested.message;
      }
    }
    if (typeof obj.reason === 'string' && obj.reason.trim().length > 0) {
      return obj.reason;
    }
    if (typeof obj.statusText === 'string' && obj.statusText.trim().length > 0) {
      return obj.statusText;
    }
    try {
      const serialized = JSON.stringify(err);
      if (serialized && serialized !== '{}') {
        return serialized;
      }
    } catch {
      // Ignore circular structures
    }
  }
  return '';
}

export function parseGeminiError(err: unknown): ParsedGeminiError {
  const rawMessage = extractRawErrorMessage(err);
  const errObj = err as {
    status?: number;
    code?: number;
    error?: { code?: number; status?: string; message?: string };
  } | null;

  // @google/genai often embeds JSON like {"error":{"code":503,"message":"...","status":"UNAVAILABLE"}}
  try {
    const jsonStart = rawMessage.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        return {
          code:
            typeof parsed.error.code === 'number'
              ? parsed.error.code
              : typeof errObj?.status === 'number'
                ? errObj.status
                : null,
          status: parsed.error.status || '',
          message: parsed.error.message || rawMessage,
        };
      }
    }
  } catch {
    // Fall through to structured/raw error fields
  }

  const numericCode =
    typeof errObj?.error?.code === 'number'
      ? errObj.error.code
      : typeof errObj?.status === 'number'
        ? errObj.status
        : typeof errObj?.code === 'number'
          ? errObj.code
          : rawMessage.includes('404')
            ? 404
            : rawMessage.includes('429')
              ? 429
              : rawMessage.includes('503')
                ? 503
                : null;

  return {
    code: numericCode,
    status: typeof errObj?.error?.status === 'string' ? errObj.error.status : '',
    message: rawMessage,
  };
}

export function isTransientGeminiError(err: unknown): boolean {
  const info = parseGeminiError(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();
  return (
    info.code === 503 ||
    info.code === 500 ||
    info.code === 504 ||
    combined.includes('UNAVAILABLE') ||
    combined.includes('HIGH DEMAND') ||
    combined.includes('OVERLOADED') ||
    combined.includes('DEADLINE_EXCEEDED') ||
    combined.includes('ECONNRESET') ||
    combined.includes('ETIMEDOUT') ||
    combined.includes('FETCH FAILED')
  );
}

export function isQuotaGeminiError(err: unknown): boolean {
  const info = parseGeminiError(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();
  return (
    info.code === 429 ||
    combined.includes('RESOURCE_EXHAUSTED') ||
    combined.includes('QUOTA')
  );
}

export function isRecoverableFallbackError(err: unknown): boolean {
  const info = parseGeminiError(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();
  return (
    isTransientGeminiError(err) ||
    isQuotaGeminiError(err) ||
    info.code === 404 ||
    combined.includes('NOT_FOUND') ||
    combined.includes('EMPTY RESPONSE') ||
    combined.includes('FAILED TO PARSE STRUCTURED JSON')
  );
}

/**
 * Safely parses a JSON object from a Gemini response, stripping optional
 * markdown code fences (` ```json ... ``` `) or stray surrounding text.
 */
export function extractJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(unfenced) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Attempt extracting outermost JSON object substring
  }

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = unfenced.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error(
    'Failed to parse structured JSON response from Gemini triage agent.'
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  options?: { maxAttempts?: number; baseDelayMs?: number }
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 700;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientGeminiError(err)) {
        const jitter = Math.floor(Math.random() * 250);
        await sleep(baseDelayMs * Math.pow(2, attempt - 1) + jitter);
        continue;
      }
      throw err;
    }
  }

  throw lastErr;
}

export async function runWithModelFallback<T>(
  models: string[],
  runner: (model: string) => Promise<T>,
  options?: { maxAttemptsPerModel?: number }
): Promise<{ result: T; modelUsed: string }> {
  const uniqueModels = Array.from(new Set(models));
  const nowMs = Date.now();

  // Prioritize models NOT currently in a 429 quota cooldown so requests succeed
  // immediately on the healthy fallback (e.g., gemini-3.1-flash-lite) without
  // repeatedly failing against an exhausted daily quota.
  const readyModels = uniqueModels.filter((m) => !isModelInQuotaCooldown(m, nowMs));
  const orderedModels = readyModels.length > 0 ? readyModels : uniqueModels;

  let lastErr: unknown;

  for (let i = 0; i < orderedModels.length; i++) {
    const model = orderedModels[i];
    try {
      const result = await withGeminiRetry(() => runner(model), {
        maxAttempts: options?.maxAttemptsPerModel ?? 2,
        baseDelayMs: 650,
      });
      return { result, modelUsed: model };
    } catch (err) {
      lastErr = err;
      const info = parseGeminiError(err);
      const isLast = i === orderedModels.length - 1;

      if (isQuotaGeminiError(err)) {
        markModelQuotaCooldown(model, err);
      }

      if (!isLast && isRecoverableFallbackError(err)) {
        // Expected automatic failover to secondary model — log as info, not error
        console.log(
          `[Gemini] Switching from ${model} (code=${info.code ?? 'n/a'} ${info.status || 'recoverable'}) to ${orderedModels[i + 1]}`
        );
        continue;
      }
      throw err;
    }
  }

  throw lastErr;
}

export function formatGeminiHttpError(
  err: unknown,
  lang: 'en' | 'ar' = 'en'
): { httpStatus: number; message: string; retryable: boolean } {
  const info = parseGeminiError(err);
  const upper = `${info.status} ${info.message}`.toUpperCase();
  const isAr = lang === 'ar';

  if (
    upper.includes('GEMINI_API_KEY') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    info.code === 403 ||
    upper.includes('PERMISSION_DENIED')
  ) {
    return {
      httpStatus: 503,
      retryable: false,
      message: isAr
        ? 'مفتاح Gemini API غير مضبوط أو غير صالح. يرجى التحقق من المفتاح في لوحة Settings > Secrets.'
        : 'The Gemini API key is missing or invalid. Please check your API key in Settings > Secrets.',
    };
  }

  if (info.code === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    console.log(
      `[Gemini Quota] code=429 status=${info.status || 'RESOURCE_EXHAUSTED'}`
    );
    return {
      httpStatus: 429,
      retryable: true,
      message: isAr
        ? 'تم الوصول إلى الحد الأقصى لحصة استخدام Gemini API الحالية. يمكنك المحاولة بعد قليل أو اختيار مفتاح API مفعّل عليه الفوترة من Settings > Secrets لزيادة الحصة.'
        : 'Gemini API quota limit has been reached. Please wait briefly or select a billing-enabled API key in Settings > Secrets to increase your quota.',
    };
  }

  if (isTransientGeminiError(err)) {
    return {
      httpStatus: 503,
      retryable: true,
      message: isAr
        ? 'خدمة الذكاء الاصطناعي تواجه ضغطاً مرتفعاً مؤقتاً حالياً. اضغط "إعادة المحاولة" خلال لحظات.'
        : 'The Gemini AI service is temporarily experiencing high demand. Please click Retry in a moment.',
    };
  }

  if (info.code === 404 || upper.includes('NOT_FOUND')) {
    return {
      httpStatus: 502,
      retryable: true,
      message: isAr
        ? 'نموذج الذكاء الاصطناعي المطلوب غير متاح مؤقتاً على هذه النسخة من الخدمة. يرجى إعادة المحاولة.'
        : info.message || 'The requested Gemini model is temporarily unavailable. Please try again.',
    };
  }

  if (info.code === 400 || upper.includes('INVALID_ARGUMENT')) {
    return {
      httpStatus: 400,
      retryable: false,
      message: isAr
        ? 'تعذر معالجة صيغة الطلب لدى المساعد الذكي. يرجى إعادة صياغة رسالتك والمحاولة مجدداً.'
        : info.message || 'The AI assistant could not process this request format. Please rephrase and try again.',
    };
  }

  console.error(
    `[Gemini Error] code=${info.code ?? 'n/a'} status=${info.status || 'n/a'} msg=${info.message.slice(0, 240)}`
  );

  return {
    httpStatus: 502,
    retryable: true,
    message: isAr
      ? 'تعذر الحصول على رد من المساعد الذكي حالياً. يرجى المحاولة مرة أخرى.'
      : info.message || 'Unable to get a response from the AI assistant right now.',
  };
}
