import { ThinkingLevel } from '@google/genai';
import express, { type Response } from 'express';
import { isCloudSqlConfigured } from '../../src/db/index.ts';
import {
  appendAiChatMessage,
  createOrGetAiSession,
  getAiSessionWithMessages,
  getOrCreateCloudUser,
  listUserAiSessions,
} from '../../src/db/users.ts';
import {
  formatGeminiHttpError,
  getGeminiBetaClient,
  getGeminiClient,
  runWithModelFallback,
} from '../agents/geminiClient.ts';
import {
  createAuthMiddleware,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import type { HotelRepository } from '../db/database.ts';
import { retrieveHotelKnowledge } from '../rag/retriever.ts';
import type { AuthUser } from '../types.ts';

interface GroundingSource {
  title: string;
  uri: string;
}

const PERSONA_PROMPTS: Record<string, string> = {
  concierge:
    'You are Lumière AI Concierge, an elegant 5-star luxury hotel assistant. Provide poised, accurate, practical answers about hotel amenities, dining, wellness, local etiquette, and guest requests. Reply naturally in the user’s language (Arabic or English).',
  travel:
    'You are Lumière City & Travel Insider, a knowledgeable private concierge specializing in live local recommendations, fine dining, cultural landmarks, flight/airport transit advice, weather, and curated itineraries. Cite live web facts concisely when search grounding is active. Reply naturally in the user’s language (Arabic or English).',
  operations:
    'You are Lumière Hospitality Operations Advisor, assisting hotel staff and Duty Managers with SOP guidance, VIP service recovery scripts, shift handover summaries, SLA prioritization, and multilingual guest communications. Be structured, concise, and actionable. Reply in the user’s language (Arabic or English).',
};

function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const candidates = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{
            web?: { uri?: string; title?: string };
          }>;
        };
      }>;
    }
  )?.candidates;
  const chunks = candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const safeUri = sanitizeHttpUrl(chunk?.web?.uri);
    if (!safeUri || seen.has(safeUri)) continue;
    seen.add(safeUri);
    const title =
      typeof chunk?.web?.title === 'string' && chunk.web.title.trim().length > 0
        ? chunk.web.title.trim().slice(0, 120)
        : new URL(safeUri).hostname;
    sources.push({ title, uri: safeUri });
  }
  return sources.slice(0, 8);
}

function resolveUserUid(user: AuthUser): string {
  return user.cloud_uid || user.id;
}

function resolveUserEmail(user: AuthUser): string {
  return user.email || `${user.id}@lumiere-hotel.com`;
}

/**
 * Ensures multi-turn chat history passed to `ai.chats.create({ history })`
 * strictly alternates `user` -> `model`, begins with `user`, and ends with
 * `model` before `chat.sendMessage({ message })` appends the new user turn.
 */
function sanitizeChatHistory(
  rawTurns: Array<{ role: 'user' | 'model'; text: string }>
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const merged: Array<{ role: 'user' | 'model'; text: string }> = [];
  for (const turn of rawTurns) {
    const cleanText = turn.text.trim();
    if (!cleanText) continue;
    if (merged.length === 0 && turn.role !== 'user') {
      continue;
    }
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.text = `${prev.text}\n\n${cleanText}`.slice(0, 4000);
    } else {
      merged.push({ role: turn.role, text: cleanText.slice(0, 3000) });
    }
  }
  while (merged.length > 0 && merged[merged.length - 1].role === 'user') {
    merged.pop();
  }
  return merged.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));
}

export function createAiRouter(repo: HotelRepository): express.Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(repo);

  // GET /api/ai/chat/sessions — load persisted Cloud SQL chat sessions for authenticated user
  router.get(
    '/chat/sessions',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!isCloudSqlConfigured()) {
        res.json({ sessions: [] });
        return;
      }
      try {
        const sessions = await listUserAiSessions(resolveUserUid(req.authUser));
        res.json({ sessions });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load chat sessions right now.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // GET /api/ai/chat/sessions/:id — load messages for a specific Cloud SQL chat session (owner-checked)
  router.get(
    '/chat/sessions/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const rawId = String(req.params.id || '');
      if (!/^\d+$/.test(rawId)) {
        res.status(400).json({ error: 'Invalid session ID.' });
        return;
      }
      if (!isCloudSqlConfigured()) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      try {
        const data = await getAiSessionWithMessages(
          resolveUserUid(req.authUser),
          Number.parseInt(rawId, 10)
        );
        if (!data) {
          res.status(404).json({ error: 'Conversation session not found.' });
          return;
        }
        res.json(data);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load conversation messages.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // POST /api/ai/chat — Multi-turn Gemini Chatbot (ai.chats.create + optional Google Search Grounding + Cloud SQL persistence)
  router.post(
    '/chat',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const message =
        typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message || message.length > 4000) {
        res.status(400).json({
          error: 'Message must be between 1 and 4,000 characters.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
        return;
      }

      const allowedPersonas =
        req.authUser.role === 'guest'
          ? ['concierge', 'travel']
          : ['operations', 'travel'];
      const personaKey =
        typeof req.body?.persona === 'string' &&
        allowedPersonas.includes(req.body.persona)
          ? req.body.persona
          : allowedPersonas[0];

      const useSearch = Boolean(req.body?.use_search);
      const requestedModel =
        typeof req.body?.model === 'string' ? req.body.model : 'gemini-4-hydrogen';

      // Select validated model and thinking level (never deprecated models; never temperature on Gemini 4)
      let model = 'gemini-4-hydrogen';
      let thinkingLevel: ThinkingLevel | undefined = ThinkingLevel.LOW;

      if (useSearch) {
        model = 'gemini-4-hydrogen';
        thinkingLevel = ThinkingLevel.MEDIUM;
      } else if (requestedModel === 'gemini-3.1-flash-lite') {
        model = 'gemini-3.1-flash-lite';
        thinkingLevel = undefined;
      } else if (requestedModel === 'gemini-4-hydrogen-deep') {
        model = 'gemini-4-hydrogen';
        thinkingLevel = ThinkingLevel.XHIGH;
      } else {
        model = 'gemini-4-hydrogen';
        thinkingLevel = ThinkingLevel.LOW;
      }

      const language = req.body?.language === 'ar' ? 'ar' : 'en';
      const sessionIdInput =
        typeof req.body?.session_id === 'number' &&
        Number.isSafeInteger(req.body.session_id) &&
        req.body.session_id > 0
          ? req.body.session_id
          : undefined;

      // Retrieve relevant hotel knowledge excerpts when in concierge or operations persona
      const kbChunks =
        personaKey === 'concierge' || personaKey === 'operations'
          ? await retrieveHotelKnowledge(message, 2)
          : [];
      const kbContext =
        kbChunks.length > 0
          ? `\n\nVERIFIED LUMIÈRE HOTEL KNOWLEDGE:\n${kbChunks
              .map((c) => `[${c.title}] ${c.content}`)
              .join('\n')}`
          : '';

      const userContext = `Signed-in user: ${req.authUser.name} (Role: ${req.authUser.role}${
        req.authUser.room_number ? `, Suite #${req.authUser.room_number}` : ''
      }${req.authUser.department ? `, Department: ${req.authUser.department}` : ''}). UI language preference: ${
        language === 'ar' ? 'Arabic' : 'English'
      }.`;

      const systemInstruction = `${PERSONA_PROMPTS[personaKey]}\n${userContext}${kbContext}`;

      // Build multi-turn history either from Cloud SQL session or sanitized client history
      const priorTurns: Array<{ role: 'user' | 'model'; text: string }> = [];
      let persistedSessionId: number | null = null;

      if (isCloudSqlConfigured()) {
        try {
          const cloudUser = await getOrCreateCloudUser({
            uid: resolveUserUid(req.authUser),
            email: resolveUserEmail(req.authUser),
            displayName: req.authUser.name,
            role: req.authUser.role,
            roomNumber: req.authUser.room_number ?? null,
            department: req.authUser.department ?? null,
          });

          if (sessionIdInput) {
            const existing = await getAiSessionWithMessages(
              resolveUserUid(req.authUser),
              sessionIdInput
            );
            if (existing) {
              persistedSessionId = existing.session.id;
              for (const m of existing.messages.slice(-16)) {
                priorTurns.push({ role: m.role, text: m.content });
              }
            }
          }

          if (!persistedSessionId) {
            const session = await createOrGetAiSession({
              userId: cloudUser.id,
              title: message.slice(0, 64),
              persona: personaKey,
              model: requestedModel,
              useSearch,
            });
            persistedSessionId = session.id;
          }
        } catch (dbErr) {
          console.error('[AI Chat Cloud SQL Setup Error]', dbErr);
        }
      }

      if (priorTurns.length === 0 && Array.isArray(req.body?.history)) {
        for (const item of req.body.history.slice(-16)) {
          if (
            item &&
            (item.role === 'user' || item.role === 'model') &&
            typeof item.content === 'string' &&
            item.content.trim().length > 0
          ) {
            priorTurns.push({
              role: item.role,
              text: item.content.trim().slice(0, 3000),
            });
          }
        }
      }

      const sanitizedHistory = sanitizeChatHistory(priorTurns);

      try {
        const candidateModels = useSearch
          ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']
          : model === 'gemini-3.1-flash-lite'
            ? ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']
            : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

        const {
          result: { response, reply },
          modelUsed,
        } = await runWithModelFallback(
          candidateModels,
          async (activeModel) => {
            const chatConfig: Record<string, unknown> = {
              systemInstruction,
            };
            if (activeModel === 'gemini-4-hydrogen' && thinkingLevel) {
              chatConfig.thinkingConfig = { thinkingLevel };
            }
            if (useSearch) {
              chatConfig.tools = [{ googleSearch: {} }];
            }

            const chat = ai.chats.create({
              model: activeModel,
              history: sanitizedHistory,
              config: chatConfig,
            });

            const resObj = await chat.sendMessage({ message });
            const text = (resObj.text ?? '').trim();
            if (!text) {
              throw new Error('Gemini returned an empty response for chat.');
            }
            return { response: resObj, reply: text };
          },
          { maxAttemptsPerModel: 2 }
        );

        const sources = useSearch ? extractGroundingSources(response) : [];

        if (persistedSessionId && isCloudSqlConfigured()) {
          try {
            await appendAiChatMessage({
              sessionId: persistedSessionId,
              role: 'user',
              content: message,
            });
            await appendAiChatMessage({
              sessionId: persistedSessionId,
              role: 'model',
              content: reply,
              modelUsed,
              sources,
            });
          } catch (saveErr) {
            console.error('[AI Chat Persist Error]', saveErr);
          }
        }

        res.json({
          session_id: persistedSessionId,
          reply,
          model_used: modelUsed,
          sources,
          created_at: new Date().toISOString(),
        });
      } catch (err) {
        const formatted = formatGeminiHttpError(err, language);
        res.status(formatted.httpStatus).json({
          error: formatted.message,
          retryable: formatted.retryable,
        });
      }
    }
  );

  // POST /api/ai/search — Live Google Search Grounding (gemini-4-hydrogen + googleSearch tool)
  router.post(
    '/search',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const query =
        typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const language = req.body?.language === 'ar' ? 'ar' : 'en';

      if (!query || query.length > 1200) {
        res.status(400).json({
          error: 'Search query must be between 1 and 1,200 characters.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
        return;
      }

      try {
        const hasArabic = /[\u0600-\u06FF]/.test(query);
        const targetLang = hasArabic || language === 'ar' ? 'Arabic' : 'English';

        const { result: response } = await runWithModelFallback(
          ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
          async (activeModel) => {
            const resObj = await ai.models.generateContent({
              model: activeModel,
              contents: query,
              config: {
                systemInstruction: `You are Lumière Hotel Live Concierge powered by real-time web search. Answer accurately with up-to-date facts (weather, flights, local restaurants, events, currency, museum hours) in clear, warm ${targetLang}.`,
                tools: [{ googleSearch: {} }],
                ...(activeModel === 'gemini-4-hydrogen'
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            });
            if (!(resObj.text ?? '').trim()) {
              throw new Error('Gemini returned an empty response for live search.');
            }
            return resObj;
          },
          { maxAttemptsPerModel: 2 }
        );

        const answer = (response.text ?? '').trim();
        const sources = extractGroundingSources(response);

        res.json({
          answer:
            answer ||
            (targetLang === 'Arabic'
              ? 'تعذر العثور على إجابة محدثة حالياً.'
              : 'Unable to retrieve a live grounded answer right now.'),
          sources,
        });
      } catch (err) {
        const formatted = formatGeminiHttpError(err, language);
        res.status(formatted.httpStatus).json({
          error: formatted.message,
          retryable: formatted.retryable,
        });
      }
    }
  );

  // POST /api/ai/transcribe — Audio Transcription using gemini-3.5-transcribe
  router.post(
    '/transcribe',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const audioBase64 =
        typeof req.body?.audio_base64 === 'string'
          ? req.body.audio_base64.trim()
          : '';
      const rawMime =
        typeof req.body?.mime_type === 'string'
          ? req.body.mime_type.trim().toLowerCase()
          : 'audio/webm';
      const mimeType = rawMime.split(';')[0] || 'audio/webm';
      const language = req.body?.language === 'ar' ? 'ar' : 'en';

      if (!audioBase64) {
        res.status(400).json({ error: 'Audio recording payload is required.' });
        return;
      }
      if (audioBase64.length > 14_000_000) {
        res.status(413).json({
          error: 'Audio clip is too large. Please keep recordings under 2 minutes.',
        });
        return;
      }
      if (!mimeType.startsWith('audio/')) {
        res.status(400).json({ error: 'Invalid audio MIME type.' });
        return;
      }

      const betaAi = getGeminiBetaClient();
      const ai = getGeminiClient();
      if (!betaAi || !ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
        });
        return;
      }

      try {
        const { result: response } = await runWithModelFallback(
          ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
          (activeModel) => {
            const client =
              activeModel === 'gemini-3.5-transcribe' ? betaAi : ai;
            return client.models.generateContent({
              model: activeModel,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: audioBase64,
                    },
                  },
                  {
                    text:
                      language === 'ar'
                        ? 'قم بتفريغ هذا التسجيل الصوتي بدقة بنفس اللغة المنطوقة (العربية أو الإنجليزية). أعد النص المفرّغ فقط دون أي مقدمات.'
                        : 'Transcribe this audio accurately in its spoken language (English or Arabic). Return only the clean transcription text without any preamble.',
                  },
                ],
              },
            });
          },
          { maxAttemptsPerModel: 2 }
        );

        const text = (response.text ?? '').trim();
        res.json({ text });
      } catch (err) {
        const formatted = formatGeminiHttpError(err, language);
        res.status(formatted.httpStatus).json({
          error: formatted.message,
          retryable: formatted.retryable,
        });
      }
    }
  );

  return router;
}
