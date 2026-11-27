import { ThinkingLevel, Type } from '@google/genai';
import { retrieveHotelKnowledge } from '../rag/retriever.ts';
import {
  DEPARTMENTS,
  PRIORITIES,
  SENTIMENTS,
  type ChatMessageRecord,
  type Department,
  type Priority,
  type RoomRecord,
  type Sentiment,
  type TriageResult,
} from '../types.ts';
import {
  extractJsonObject,
  getGeminiClient,
  runWithModelFallback,
} from './geminiClient.ts';

function isValidDepartment(val: string): val is Department {
  return (DEPARTMENTS as readonly string[]).includes(val);
}

function isValidPriority(val: string): val is Priority {
  return (PRIORITIES as readonly string[]).includes(val);
}

function isValidSentiment(val: string): val is Sentiment {
  return (SENTIMENTS as readonly string[]).includes(val);
}

export type ConciergePipelineFn = (params: {
  room: RoomRecord;
  message: string;
  recentHistory: ChatMessageRecord[];
  language?: 'en' | 'ar';
}) => Promise<TriageResult>;

export async function runConciergeAndTriagePipeline(params: {
  room: RoomRecord;
  message: string;
  recentHistory: ChatMessageRecord[];
  language?: 'en' | 'ar';
}): Promise<TriageResult> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets to enable the Lumière AI Concierge.'
    );
  }

  // Stage 1: RAG retrieval from Lumière Hotel Knowledge Base
  const retrievedChunks = await retrieveHotelKnowledge(params.message, 3);
  const ragContext = retrievedChunks
    .map(
      (chunk) =>
        `[${chunk.category} — ${chunk.title}]\n${chunk.content}`
    )
    .join('\n\n');

  const historyContext = params.recentHistory
    .slice(-6)
    .map((m) => `${m.sender.toUpperCase()}: ${m.content}`)
    .join('\n');

  const hasArabicChars = /[\u0600-\u06FF]/.test(params.message);
  const targetLang = hasArabicChars || params.language === 'ar' ? 'Arabic' : 'English';

  const systemInstruction = `You are the Lumière Hotel & Suites Multi-Agent AI Concierge & Operations Triage System.
You perform two coordinated roles in a single structured response:
1. **RAG Luxury Concierge**: Answer informational hotel questions (dining hours, spa, Wi-Fi, room service menu & prices, check-out policies, local guide) accurately using ONLY the verified Knowledge Base excerpts provided below. Speak in a warm, poised, 5-star luxury hospitality tone, addressing the guest respectfully. Never invent prices or hours not present in the Knowledge Base.
   - IMPORTANT LANGUAGE RULE: Write "reply" and "recommended_upsell" strictly in ${targetLang}. Keep "department", "priority", and "sentiment" strictly in their required English enum values so backend operations routing remains standardized. Write "ai_summary" concisely in English for hotel staff dispatch.
2. **Operations Triage & Ticket Extraction Agent**: Determine whether the guest's message requires action by hotel staff (requesting items, room service order, maintenance repair, housekeeping, concierge booking/transfer, front desk checkout/billing, or security/medical help).
   - Set "is_actionable" to false ONLY for pure informational questions or polite thanks with no service action requested.
   - Set "is_actionable" to true whenever the guest requests delivery, repair, cleaning, booking, late check-out, complaints, or urgent help.
   - Choose "department" strictly from: Housekeeping, Maintenance, Room Service, Concierge, Front Desk, Security.
   - Choose "priority" strictly from: Low, Medium, High, Urgent.
     * Mark "Urgent" for safety hazards, water leaks, lockouts, medical issues, complete HVAC/power failures, or angry VIP escalations.
     * Mark "High" for uncomfortable room faults (AC warm/noisy), delayed orders, broken safes, or frustrated guests.
     * Mark "Medium" for standard housekeeping deliveries, room service orders, or chauffeur bookings.
     * Mark "Low" for routine future inquiries or non-urgent front desk requests.
   - Choose "sentiment" strictly from: Positive, Neutral, Frustrated, Angry.
   - Provide a concise, operational "ai_summary" (max 18 words) written for hotel staff dispatch.
   - In "reply", write the warm guest-facing response (2–4 concise sentences). If is_actionable is true, reassure the guest that the appropriate department has been dispatched immediately and give an expected SLA timeframe (Urgent: under 10 mins, High: under 20 mins, Medium/Low: promptly).
   - Optionally include a tasteful, context-appropriate "recommended_upsell" (short 1-sentence luxury amenity suggestion grounded in the Knowledge Base) ONLY when guest sentiment is Positive or Neutral; set to empty string when Frustrated or Angry.

VERIFIED LUMIÈRE KNOWLEDGE BASE EXCERPTS:
${ragContext}`;

  const prompt = `GUEST PROFILE:
- Name: ${params.room.guest_name}
- Room: ${params.room.room_type} ${params.room.room_number} (Floor ${params.room.floor})
- VIP Status: ${params.room.vip_status ? 'VIP Guest' : 'Standard Guest'}
- Stay: ${params.room.check_in} to ${params.room.check_out}

RECENT CONVERSATION:
${historyContext || '(New conversation)'}

NEW GUEST MESSAGE:
"${params.message}"

Analyze the message, apply the hotel knowledge base, classify triage fields, and craft the concierge reply.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      is_actionable: {
        type: Type.BOOLEAN,
        description:
          'True if staff action, delivery, repair, booking, complaint handling, or emergency dispatch is needed.',
      },
      department: {
        type: Type.STRING,
        description:
          'One of: Housekeeping, Maintenance, Room Service, Concierge, Front Desk, Security',
      },
      priority: {
        type: Type.STRING,
        description: 'One of: Low, Medium, High, Urgent',
      },
      sentiment: {
        type: Type.STRING,
        description: 'One of: Positive, Neutral, Frustrated, Angry',
      },
      ai_summary: {
        type: Type.STRING,
        description:
          'Concise staff-facing operational summary of the request (under 18 words).',
      },
      reply: {
        type: Type.STRING,
        description:
          'Warm, 5-star luxury hospitality reply directly addressing the guest.',
      },
      recommended_upsell: {
        type: Type.STRING,
        description:
          'Optional single-sentence contextual luxury recommendation when sentiment is Positive or Neutral; empty string otherwise.',
      },
    },
    required: [
      'is_actionable',
      'department',
      'priority',
      'sentiment',
      'ai_summary',
      'reply',
    ],
  };

  const { result: parsed } = await runWithModelFallback(
    ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    async (activeModel) => {
      const response = await ai.models.generateContent({
        model: activeModel,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          ...(activeModel === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseSchema,
        },
      });
      const rawText = response.text?.trim();
      if (!rawText) {
        throw new Error('Gemini returned an empty response for concierge triage.');
      }
      return extractJsonObject(rawText);
    },
    { maxAttemptsPerModel: 2 }
  );

  const department =
    typeof parsed.department === 'string' && isValidDepartment(parsed.department)
      ? parsed.department
      : 'Concierge';

  let priority: Priority =
    typeof parsed.priority === 'string' && isValidPriority(parsed.priority)
      ? parsed.priority
      : 'Medium';

  const sentiment: Sentiment =
    typeof parsed.sentiment === 'string' && isValidSentiment(parsed.sentiment)
      ? parsed.sentiment
      : 'Neutral';

  // Enforce deterministic safety guardrails for Urgent VIP/safety cases
  const lowerMsg = params.message.toLowerCase();
  if (
    /\b(leak|leaking|flood|fire|smoke|locked out|medical|ambulance|doctor|bleeding|gas|emergency)\b/.test(
      lowerMsg
    )
  ) {
    priority = 'Urgent';
  } else if (params.room.vip_status && sentiment === 'Angry') {
    priority = 'Urgent';
  }

  const upsellText =
    typeof parsed.recommended_upsell === 'string' &&
    parsed.recommended_upsell.trim().length > 0 &&
    (sentiment === 'Positive' || sentiment === 'Neutral')
      ? parsed.recommended_upsell.trim()
      : null;

  return {
    is_actionable: Boolean(parsed.is_actionable),
    department,
    priority,
    sentiment,
    ai_summary:
      typeof parsed.ai_summary === 'string' && parsed.ai_summary.trim()
        ? parsed.ai_summary.trim()
        : params.message.slice(0, 100),
    reply:
      typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : 'Thank you for reaching out to Lumière Concierge. Our team is attending to your message immediately.',
    recommended_upsell: upsellText,
    rag_sources: retrievedChunks.map((c) => c.title),
  };
}
