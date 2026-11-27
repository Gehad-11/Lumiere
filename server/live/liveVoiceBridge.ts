import { Modality, type LiveServerMessage } from '@google/genai';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  formatGeminiHttpError,
  getGeminiBetaClient,
} from '../agents/geminiClient.ts';
import { verifySessionToken } from '../auth/authService.ts';
import type { HotelRepository } from '../db/database.ts';
import type { AuthUser } from '../types.ts';

const ALLOWED_VOICES = new Set(['Zephyr', 'Aoede', 'Puck', 'Kore', 'Charon']);

interface ClientMessage {
  type?: string;
  token?: string;
  lang?: 'en' | 'ar';
  voice?: string;
  data?: string;
  text?: string;
}

interface LiveSessionHandle {
  sendRealtimeInput: (input: {
    audio: { data: string; mimeType: string };
  }) => void;
  sendClientContent?: (input: {
    turns: Array<{ role: string; parts: Array<{ text: string }> }>;
    turnComplete: boolean;
  }) => void;
  close: () => void;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveVoiceServer(
  httpServer: http.Server,
  repo: HotelRepository
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname !== '/api/live-voice') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let authedUser: AuthUser | null = null;
    let liveSession: LiveSessionHandle | null = null;
    let connecting = false;
    let closed = false;

    const cleanup = () => {
      closed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (rawData) => {
      if (closed) return;

      let msg: ClientMessage;
      try {
        msg = JSON.parse(rawData.toString('utf8')) as ClientMessage;
      } catch {
        sendJson(clientWs, {
          type: 'error',
          message: 'Invalid voice protocol message.',
        });
        return;
      }

      // Step 1: Authenticate & open Gemini 3.8 Live session
      if (msg.type === 'auth') {
        if (connecting || liveSession) return;

        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const verified = token ? verifySessionToken(repo, token) : null;
        if (!verified) {
          sendJson(clientWs, {
            type: 'error',
            message: 'Authentication required for Live Voice Concierge.',
          });
          clientWs.close(4001, 'Unauthorized');
          return;
        }

        const ai = getGeminiBetaClient();
        if (!ai) {
          sendJson(clientWs, {
            type: 'error',
            message:
              'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
          });
          clientWs.close(4002, 'API Key Missing');
          return;
        }

        authedUser = verified.user;
        connecting = true;

        const lang = msg.lang === 'ar' ? 'ar' : 'en';
        const voiceName =
          typeof msg.voice === 'string' && ALLOWED_VOICES.has(msg.voice)
            ? msg.voice
            : 'Zephyr';

        const roleSummary =
          authedUser.role === 'guest'
            ? `hotel guest staying in Suite #${authedUser.room_number || '504'}`
            : authedUser.role === 'staff'
              ? `hotel staff member in ${authedUser.department || 'Operations'}`
              : 'Hotel Duty Manager';

        const systemInstruction =
          lang === 'ar'
            ? `أنت الكونسيرج الصوتي الفوري لفندق لوميير الفاخر (Lumière Hotel & Suites). تتحدث الآن مع ${authedUser.name} (${roleSummary}). كن دافئاً، مهنياً، ومختصراً وواضحاً في إجاباتك الصوتية باللغة العربية أو الإنجليزية بحسب لغة المتحدث.`
            : `You are the real-time voice concierge for Lumière Hotel & Suites, a 5-star luxury hotel. You are speaking with ${authedUser.name} (${roleSummary}). Speak naturally, warmly, and concisely in a poised luxury hospitality tone in English or Arabic matching the speaker.`;

        let liveErrorSent = false;
        const emitLiveError = (err: unknown) => {
          if (closed || liveErrorSent) return;
          liveErrorSent = true;
          const formatted = formatGeminiHttpError(err, lang);
          sendJson(clientWs, { type: 'error', message: formatted.message });
        };

        try {
          const session = await ai.live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                if (!closed) {
                  sendJson(clientWs, {
                    type: 'ready',
                    voice: voiceName,
                    model: 'gemini-3.8-live',
                  });
                }
              },
              onmessage: (liveMessage: LiveServerMessage) => {
                if (closed) return;

                const serverContent = liveMessage.serverContent;
                if (!serverContent) return;

                if (serverContent.interrupted) {
                  sendJson(clientWs, { type: 'interrupted' });
                }

                if (serverContent.inputTranscription?.text) {
                  sendJson(clientWs, {
                    type: 'input_transcript',
                    text: serverContent.inputTranscription.text,
                  });
                }

                if (serverContent.outputTranscription?.text) {
                  sendJson(clientWs, {
                    type: 'output_transcript',
                    text: serverContent.outputTranscription.text,
                  });
                }

                const parts = serverContent.modelTurn?.parts;
                if (Array.isArray(parts)) {
                  for (const part of parts) {
                    const audioData = part.inlineData?.data;
                    if (audioData) {
                      sendJson(clientWs, {
                        type: 'audio',
                        data: audioData,
                      });
                    }
                  }
                }

                if (serverContent.turnComplete) {
                  sendJson(clientWs, { type: 'turn_complete' });
                }
              },
              onerror: (err: unknown) => {
                emitLiveError(err);
              },
              onclose: () => {
                if (!closed && !liveErrorSent) {
                  sendJson(clientWs, { type: 'closed' });
                }
                liveSession = null;
              },
            },
          });

          if (closed) {
            session.close();
            return;
          }

          liveSession = session as unknown as LiveSessionHandle;
        } catch (err) {
          emitLiveError(err);
          clientWs.close(4003, 'Live Connect Failed');
        } finally {
          connecting = false;
        }
        return;
      }

      if (!authedUser || !liveSession) {
        return;
      }

      // Step 2: Forward 16kHz PCM audio chunk to Gemini Live API
      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch (err) {
          console.error('[Live Voice Forward Error]', err);
        }
        return;
      }

      // Optional text nudge during live session
      if (
        msg.type === 'text' &&
        typeof msg.text === 'string' &&
        msg.text.trim().length > 0 &&
        liveSession.sendClientContent
      ) {
        try {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        } catch (err) {
          console.error('[Live Voice Text Error]', err);
        }
      }
    });
  });

  return wss;
}
