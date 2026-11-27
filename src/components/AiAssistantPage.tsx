import {
  AudioLines,
  ExternalLink,
  Globe,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import type { Language } from '../i18n/translations';
import type {
  AiChatMessageItem,
  AiChatSessionSummary,
  AuthUser,
  GroundingSource,
} from '../types';
import { apiFetch, getAuthToken } from '../utils/apiClient';
import { useAudioTranscriber } from '../utils/audioTranscribe';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface AiAssistantPageProps {
  user: AuthUser;
  lang: Language;
}

interface LiveTranscriptItem {
  id: string;
  speaker: 'user' | 'assistant';
  text: string;
}

function float32ToPcm16Base64(input: Float32Array): string {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64Pcm24kToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLen / 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function AiAssistantPage({ user, lang }: AiAssistantPageProps) {
  const isAr = lang === 'ar';
  const [activeMode, setActiveMode] = useState<'chat' | 'voice'>('chat');

  // --- Multi-Turn Chat State ---
  const [sessions, setSessions] = useState<AiChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AiChatMessageItem[]>([]);
  const [persona, setPersona] = useState<string>(
    user.role === 'guest' ? 'concierge' : 'operations'
  );
  const [modelTier, setModelTier] = useState<string>('gemini-4-hydrogen');
  const [useSearch, setUseSearch] = useState<boolean>(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [loadingSessions, setLoadingSessions] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Audio Transcription hook
  const transcriber = useAudioTranscriber(lang);

  // --- Live Voice State ---
  const [voiceName, setVoiceName] = useState<string>('Zephyr');
  const [callState, setCallState] = useState<
    'idle' | 'connecting' | 'live' | 'error'
  >('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const isMutedRef = useRef(false);
  const isLiveReadyRef = useRef(false);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await apiFetch('/api/ai/chat/sessions');
      if (res.ok) {
        const data = (await res.json()) as {
          sessions: AiChatSessionSummary[];
        };
        setSessions(data.sessions || []);
      }
    } catch {
      // Sessions sidebar stays empty gracefully if unavailable
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts.length]);

  const loadSessionMessages = useCallback(
    async (sessionId: number) => {
      setChatError(null);
      try {
        const res = await apiFetch(`/api/ai/chat/sessions/${sessionId}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          session: {
            id: number;
            persona: string;
            model: string;
            useSearch: boolean;
          };
          messages: AiChatMessageItem[];
        };
        setActiveSessionId(data.session.id);
        setPersona(data.session.persona);
        setModelTier(data.session.model);
        setUseSearch(Boolean(data.session.useSearch));
        setMessages(data.messages || []);
      } catch {
        setChatError(
          isAr
            ? 'تعذر تحميل سجل المحادثة.'
            : 'Unable to load saved conversation.'
        );
      }
    },
    [isAr]
  );

  async function handleSendChat(promptText?: string) {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;

    setSending(true);
    setChatError(null);
    if (!promptText) setInput('');

    const optimisticUser: AiChatMessageItem = {
      id: `tmp-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    const priorHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await apiFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          session_id: activeSessionId ?? undefined,
          persona,
          model: modelTier,
          use_search: useSearch,
          language: lang,
          history: priorHistory,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        session_id?: number | null;
        reply?: string;
        model_used?: string;
        sources?: GroundingSource[];
        created_at?: string;
        error?: string;
      };

      if (!res.ok || !data.reply) {
        throw new Error(
          data.error ||
            (isAr
              ? 'تعذر الحصول على رد من المساعد الذكي.'
              : 'Unable to get a response from the AI assistant.')
        );
      }

      if (data.session_id) {
        setActiveSessionId(data.session_id);
      }

      const modelMsg: AiChatMessageItem = {
        id: `model-${Date.now()}`,
        role: 'model',
        content: data.reply,
        modelUsed: data.model_used || modelTier,
        sources: data.sources || [],
        createdAt: data.created_at || new Date().toISOString(),
      };
      setMessages((prev) => [...prev, modelMsg]);
      setLastFailedPrompt(null);
      void loadSessions();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      if (!promptText) setInput(text);
      setLastFailedPrompt(text);
      setChatError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'حدث خطأ أثناء إرسال الرسالة.'
            : 'Failed to send message.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleMicToggle() {
    if (transcriber.recording) {
      const text = await transcriber.stopAndTranscribe();
      if (text) {
        setInput((prev) => (prev ? `${prev} ${text}` : text));
      }
    } else {
      await transcriber.startRecording();
    }
  }

  // --- Live Voice Call Lifecycle ---
  const stopAudioPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const endLiveVoiceCall = useCallback(() => {
    isLiveReadyRef.current = false;
    stopAudioPlayback();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore disconnect error
      }
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore ws close error
      }
      wsRef.current = null;
    }
    setMicLevel(0);
    setCallState('idle');
  }, [stopAudioPlayback]);

  useEffect(() => {
    return () => {
      endLiveVoiceCall();
    };
  }, [endLiveVoiceCall]);

  const schedulePcm24kPlayback = useCallback((base64Audio: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;

    const floatSamples = base64Pcm24kToFloat32(base64Audio);
    if (floatSamples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, floatSamples.length, 24000);
    audioBuffer.copyToChannel(floatSamples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime, nextStartTimeRef.current);
    source.start(startTime);
    nextStartTimeRef.current = startTime + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
  }, []);

  const appendTranscript = useCallback(
    (speaker: 'user' | 'assistant', chunk: string) => {
      const cleaned = chunk.trim();
      if (!cleaned) return;
      setTranscripts((prev) => {
        if (prev.length > 0 && prev[prev.length - 1].speaker === speaker) {
          const updated = [...prev];
          const last = updated[updated.length - 1];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text} ${cleaned}`.trim(),
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `${speaker}-${Date.now()}-${Math.random()}`,
            speaker,
            text: cleaned,
          },
        ];
      });
    },
    []
  );

  async function startLiveVoiceCall() {
    if (callState === 'connecting' || callState === 'live') return;
    setVoiceError(null);
    setTranscripts([]);
    setCallState('connecting');

    const token = getAuthToken();
    if (!token) {
      setVoiceError(
        isAr ? 'يرجى تسجيل الدخول أولاً.' : 'Please sign in first.'
      );
      setCallState('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 16000,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      await inputCtx.resume();
      await outputCtx.resume();
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = 0;

      const wsProtocol =
        window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${wsProtocol}//${window.location.host}/api/live-voice`
      );
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            lang,
            voice: voiceName,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
          };

          if (msg.type === 'ready') {
            isLiveReadyRef.current = true;
            setCallState('live');
            return;
          }
          if (msg.type === 'audio' && msg.data) {
            schedulePcm24kPlayback(msg.data);
            return;
          }
          if (msg.type === 'input_transcript' && msg.text) {
            appendTranscript('user', msg.text);
            return;
          }
          if (msg.type === 'output_transcript' && msg.text) {
            appendTranscript('assistant', msg.text);
            return;
          }
          if (msg.type === 'interrupted') {
            stopAudioPlayback();
            return;
          }
          if (msg.type === 'error') {
            setVoiceError(
              msg.message ||
                (isAr
                  ? 'حدث خطأ في الاتصال الصوتي.'
                  : 'Voice connection encountered an error.')
            );
            endLiveVoiceCall();
            setCallState('error');
            return;
          }
          if (msg.type === 'closed') {
            endLiveVoiceCall();
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onerror = () => {
        setVoiceError(
          isAr
            ? 'تعذر الاتصال بخدمة المحادثة الصوتية المباشرة.'
            : 'Unable to connect to the Live Voice service.'
        );
        endLiveVoiceCall();
        setCallState('error');
      };

      ws.onclose = () => {
        if (isLiveReadyRef.current) {
          endLiveVoiceCall();
        }
      };

      const sourceNode = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        if (
          !isLiveReadyRef.current ||
          isMutedRef.current ||
          !wsRef.current ||
          wsRef.current.readyState !== WebSocket.OPEN
        ) {
          return;
        }
        const inputData = ev.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < inputData.length; i += 16) {
          sum += inputData[i] * inputData[i];
        }
        const rms = Math.sqrt(sum / (inputData.length / 16));
        setMicLevel(Math.min(1, rms * 6));

        const base64Pcm = float32ToPcm16Base64(inputData);
        wsRef.current.send(JSON.stringify({ type: 'audio', data: base64Pcm }));
      };

      sourceNode.connect(processor);
      processor.connect(inputCtx.destination);
    } catch {
      endLiveVoiceCall();
      setVoiceError(
        isAr
          ? 'تعذر تشغيل الميكروفون. يرجى منح الإذن للمتصفح.'
          : 'Could not access microphone. Please grant microphone permission.'
      );
      setCallState('error');
    }
  }

  function toggleMute() {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) setMicLevel(0);
      return next;
    });
  }

  const starterPrompts = isAr
    ? user.role === 'guest'
      ? [
          'ما أفضل 3 مطاعم راقية قريبة من الفندق الليلة؟',
          'رتب لي جدول يوم سياحي فاخر لمدة 6 ساعات',
          'أخبرني عن مواعيد السبا وحمام السباحة بالفندق',
        ]
      : [
          'اكتب رسالة اعتذار راقية لضيف VIP بسبب تأخر خدمة الغرف',
          'جهّز ملخص تسليم وردية احترافي لفريق الاستقبال',
          'اقترح خطة سريعة لتحسين زمن الاستجابة للتذاكر العاجلة',
        ]
    : user.role === 'guest'
      ? [
          'Recommend 3 top fine-dining spots near the hotel tonight',
          'Plan a relaxed luxury afternoon itinerary in the city',
          'Summarize spa treatments, pool hours, and dining options',
        ]
      : [
          'Draft a poised VIP service recovery note for a delayed room order',
          'Create a structured shift handover briefing checklist',
          'Suggest steps to improve Urgent ticket SLA response times',
        ];

  return (
    <main className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-20 md:pb-8 space-y-6 animate-luxury-enter">
      {/* Opulent Private AI Salon Banner */}
      <LuxuryMediaFrame
        src={HOTEL_MEDIA.conciergeLounge}
        alt={
          isAr
            ? 'صالون الكونسيرج الذكي الفاخر في فندق لوميير وقت الغسق'
            : 'Lumière private concierge salon with marble desk and brushed gold lighting'
        }
        kenBurns
        scrim="subtle"
        className="rounded-xl shadow-[0_18px_46px_-22px_rgba(24,16,52,0.52)]"
      >
        <div className="relative z-10 px-6 sm:px-8 py-6 text-white flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-[0.18em] uppercase text-[#EED39A]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {isAr
                  ? 'ستوديو لوميير للذكاء الاصطناعي · دردشة، بحث ويب ومكالمة مباشرة'
                  : 'Lumière Private AI Salon · Chat, Web Grounding & Live Voice'}
              </span>
            </p>
            <h1 className="font-display text-3xl sm:text-[38px] font-semibold text-white mt-1 leading-tight drop-shadow-sm">
              {isAr ? 'المساعد الذكي والكونسيرج الصوتي' : 'AI Assistant & Live Voice'}
            </h1>
          </div>

          <div className="inline-flex p-1 bg-[#120D26]/65 backdrop-blur-md border border-white/20 rounded-lg self-start md:self-auto">
            <button
              type="button"
              onClick={() => setActiveMode('chat')}
              className={`h-10 px-4 inline-flex items-center gap-2 text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                activeMode === 'chat'
                  ? 'luxury-btn-gold'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{isAr ? 'المحادثة والبحث المباشر' : 'AI Chat & Search'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveMode('voice')}
              className={`h-10 px-4 inline-flex items-center gap-2 text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap ${
                activeMode === 'voice'
                  ? 'luxury-btn-gold'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              <span>{isAr ? 'المحادثة الصوتية المباشرة' : 'Live Voice Call'}</span>
            </button>
          </div>
        </div>
      </LuxuryMediaFrame>

      {/* MODE 1: MULTI-TURN CHAT + SEARCH GROUNDING + AUDIO TRANSCRIBE */}
      {activeMode === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Sidebar: Saved Conversations */}
          <aside className="lg:col-span-3 luxury-panel rounded-xl overflow-hidden flex flex-col max-h-[680px]">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
            <div className="p-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {isAr ? 'سجل المحادثات' : 'Conversations'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setActiveSessionId(null);
                  setMessages([]);
                  setChatError(null);
                }}
                className="luxury-btn-primary h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-white rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#EAD29D]" />
                <span>{isAr ? 'جديد' : 'New'}</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#ECE8F7] dark:divide-[#262242]">
              {loadingSessions ? (
                <div className="p-4 space-y-2">
                  <div className="h-8 bg-slate-200/70 dark:bg-[#23203E] rounded animate-pulse" />
                  <div className="h-8 bg-slate-200/70 dark:bg-[#23203E] rounded animate-pulse" />
                </div>
              ) : sessions.length === 0 ? (
                <div className="p-5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isAr
                    ? 'ستظهر محادثاتك المحفوظة هنا تلقائياً عند بدء الدردشة.'
                    : 'Your saved multi-turn conversations will appear here automatically.'}
                </div>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void loadSessionMessages(s.id)}
                    className={`w-full text-start px-4 py-3 text-xs transition-colors cursor-pointer ${
                      activeSessionId === s.id
                        ? 'bg-[#F4F0FA] dark:bg-[#221D40] text-[#1F1545] dark:text-white font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-[#FAF8FD] dark:hover:bg-[#1B1735]'
                    }`}
                  >
                    <p className="truncate">{s.title}</p>
                    <p className="text-[10px] text-[#9A7431] dark:text-[#DFBE7A] mt-0.5 font-mono">
                      {s.persona} {s.useSearch ? '· Web' : ''}
                    </p>
                  </button>
                ))
              )}
            </div>
          </aside>

          {/* Main Chat Workspace */}
          <section className="lg:col-span-9 luxury-panel rounded-xl overflow-hidden flex flex-col min-h-[600px] lg:h-[680px]">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />

            {/* Controls Bar */}
            <div className="px-5 py-3.5 border-b border-[#E7E0F4] dark:border-[#2B254A] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label={isAr ? 'شخصية المساعد' : 'Assistant Persona'}
                  value={persona}
                  onChange={(e) => setPersona(e.target.value)}
                  className="h-9 px-3 text-xs font-medium text-[#1F1545] dark:text-[#F1EFFA] bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                >
                  {user.role === 'guest' ? (
                    <>
                      <option value="concierge">
                        {isAr ? 'كونسيرج فندق لوميير' : 'Luxury Concierge'}
                      </option>
                      <option value="travel">
                        {isAr ? 'خبير السفر والمدينة' : 'City & Travel Insider'}
                      </option>
                    </>
                  ) : (
                    <>
                      <option value="operations">
                        {isAr
                          ? 'مستشار عمليات الفندق'
                          : 'Hotel Operations Advisor'}
                      </option>
                      <option value="travel">
                        {isAr
                          ? 'مرجع المدينة والضيافة'
                          : 'City & Hospitality Reference'}
                      </option>
                    </>
                  )}
                </select>

                <select
                  aria-label={isAr ? 'مستوى الذكاء' : 'Model Speed & Depth'}
                  value={modelTier}
                  disabled={useSearch}
                  onChange={(e) => setModelTier(e.target.value)}
                  className="h-9 px-3 text-xs font-medium text-[#1F1545] dark:text-[#F1EFFA] bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                >
                  <option value="gemini-4-hydrogen">
                    {isAr ? 'Gemini 4 متوازن' : 'Gemini 4 Balanced'}
                  </option>
                  <option value="gemini-4-hydrogen-deep">
                    {isAr ? 'Gemini 4 تفكير عميق' : 'Gemini 4 Deep Thinking'}
                  </option>
                  <option value="gemini-3.1-flash-lite">
                    {isAr ? 'Gemini 3.1 سريع فائق' : 'Gemini 3.1 Ultra-Fast'}
                  </option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setUseSearch((prev) => !prev)}
                className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border transition-all cursor-pointer whitespace-nowrap ${
                  useSearch
                    ? 'luxury-btn-primary text-white border-transparent'
                    : 'bg-white dark:bg-[#191532] text-slate-700 dark:text-slate-200 border-[#DDD5F0] dark:border-[#342D5C] hover:border-[#C49B4B]'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>
                  {useSearch
                    ? isAr
                      ? 'بحث Google المباشر: مفعّل'
                      : 'Google Search Grounding: ON'
                    : isAr
                      ? 'تفعيل بحث Google المباشر'
                      : 'Enable Google Search'}
                </span>
              </button>
            </div>

            {/* Thread Stream */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {messages.length === 0 ? (
                <div className="py-12 text-center space-y-4">
                  <div className="mx-auto w-12 h-12 rounded-full bg-gradient-to-br from-[#271C52] to-[#4A3492] dark:from-[#5D44B8] dark:to-[#8B6CE8] inline-flex items-center justify-center shadow-md ring-1 ring-[#E5C175]/45">
                    <Sparkles className="w-5 h-5 text-[#F1D28C]" />
                  </div>
                  <p className="font-display text-2xl sm:text-3xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                    {isAr
                      ? `مرحباً ${user.name}، كيف يمكنني مساعدتك اليوم؟`
                      : `Hello ${user.name}, how may I assist you today?`}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                    {isAr
                      ? 'يمكنك الكتابة، أو التحدث بالميكروفون لتفريغ كلامك تلقائياً، أو تفعيل بحث Google المباشر للحصول على معلومات حية ومصادر موثقة.'
                      : 'Type a question, dictate via microphone transcription, or toggle Google Search Grounding for live up-to-date answers with clickable citations.'}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    {starterPrompts.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => void handleSendChat(p)}
                        className="px-3.5 py-2 text-xs font-medium text-[#1F1545] dark:text-[#ECE6FF] bg-[#FAF8FD] dark:bg-[#1B1735] border border-[#DDD5F0] dark:border-[#342D5C] rounded-md hover:border-[#C49B4B] dark:hover:border-[#DFBE7A] hover:-translate-y-0.5 transition-all cursor-pointer"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        {isUser
                          ? user.name
                          : isAr
                            ? 'مساعد لوميير الذكي'
                            : 'Lumière AI'}
                      </span>
                      <div
                        className={`max-w-[88%] sm:max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line ${
                          isUser
                            ? 'bg-gradient-to-br from-[#271C52] to-[#3B2A78] dark:from-[#5D44B8] dark:to-[#7459D4] text-white shadow-sm'
                            : 'bg-white/95 dark:bg-[#18142E] text-slate-800 dark:text-slate-100 border border-[#E6DFF4] dark:border-[#2E2850] shadow-[0_2px_10px_-6px_rgba(36,27,75,0.12)]'
                        }`}
                      >
                        {msg.content}

                        {!isUser && msg.sources && msg.sources.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-[#ECE8F7] dark:border-[#2B2749] space-y-1.5">
                            <p className="text-[11px] font-semibold text-[#9A7431] dark:text-[#DFBE7A]">
                              {isAr ? 'مصادر بحث Google:' : 'Grounded Web Sources:'}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {msg.sources.map((src) => (
                                <a
                                  key={src.uri}
                                  href={src.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[#271C52] dark:text-[#DDD6FE] bg-[#F4F0FA] dark:bg-[#242044] hover:underline px-2 py-1 rounded"
                                >
                                  <span className="truncate max-w-[200px]">
                                    {src.title}
                                  </span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex flex-col items-start">
                  <div className="inline-flex items-center gap-2 rounded-xl px-4 py-3 border border-[#E6DFF4] dark:border-[#2E2850] bg-[#FAF8FD] dark:bg-[#18142E] text-xs text-slate-600 dark:text-slate-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B58C43] dark:text-[#DFBE7A]" />
                    <span>
                      {useSearch
                        ? isAr
                          ? 'جارٍ البحث المباشر وصياغة الإجابة...'
                          : 'Searching live web sources and composing reply...'
                        : isAr
                          ? 'جارٍ صياغة الرد...'
                          : 'Composing response...'}
                    </span>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {(chatError || transcriber.error) && (
              <div
                role="alert"
                className="mx-5 mb-2 px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-center justify-between gap-2"
              >
                <span className="flex-1">{chatError || transcriber.error}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {chatError && lastFailedPrompt && !sending && (
                    <button
                      type="button"
                      onClick={() => void handleSendChat(lastFailedPrompt)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{isAr ? 'إعادة المحاولة' : 'Retry'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setChatError(null);
                      setLastFailedPrompt(null);
                      transcriber.clearError();
                    }}
                    className="cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendChat();
              }}
              className="p-4 sm:px-5 border-t border-[#E7E0F4] dark:border-[#2B254A] flex items-center gap-2.5"
            >
              <button
                type="button"
                disabled={sending || transcriber.transcribing}
                onClick={() => void handleMicToggle()}
                title={
                  transcriber.recording
                    ? isAr
                      ? 'إيقاف التسجيل وتفريغ الصوت'
                      : 'Stop recording & transcribe'
                    : isAr
                      ? 'تحدث بالصوت لتفريغ النص'
                      : 'Record voice to transcribe'
                }
                className={`h-11 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer shrink-0 ${
                  transcriber.recording
                    ? 'bg-red-600 text-white border-red-600 animate-pulse'
                    : 'bg-[#F9F7FD] dark:bg-[#0E0C1D] text-[#1F1545] dark:text-[#ECE6FF] border-[#DDD5F0] dark:border-[#2F2952] hover:border-[#C49B4B]'
                }`}
              >
                {transcriber.transcribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : transcriber.recording ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {transcriber.transcribing
                    ? isAr
                      ? 'تفريغ...'
                      : 'Transcribing...'
                    : transcriber.recording
                      ? isAr
                        ? 'إيقاف'
                        : 'Stop'
                      : isAr
                        ? 'إملاء صوتي'
                        : 'Voice'}
                </span>
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending}
                placeholder={
                  useSearch
                    ? isAr
                      ? 'اسأل أي سؤال محدث من الويب (طقس، رحلات، مطاعم)...'
                      : 'Ask any live web question (weather, flights, restaurants)...'
                    : isAr
                      ? 'اكتب رسالتك أو اضغط زر الإملاء الصوتي...'
                      : 'Type your message or tap Voice to transcribe...'
                }
                className="flex-1 h-11 px-4 text-sm text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
              />

              <button
                type="submit"
                disabled={sending || input.trim().length === 0}
                className="luxury-btn-primary h-11 px-5 inline-flex items-center gap-2 text-sm font-medium text-white disabled:opacity-50 rounded-md cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4 text-[#EAD29D]" />
                <span>{isAr ? 'إرسال' : 'Send'}</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* MODE 2: REAL-TIME LIVE VOICE CONCIERGE */}
      {activeMode === 'voice' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Voice Call Control Console */}
          <section className="lg:col-span-5 luxury-panel rounded-xl overflow-hidden flex flex-col justify-between">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
            <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between space-y-6">
              <div>
                <p className="text-[11px] font-medium tracking-[0.18em] uppercase text-[#9A7431] dark:text-[#DFBE7A]">
                  {isAr
                    ? 'محادثة صوتية فورية ثنائية الاتجاه'
                    : 'Real-Time Bidirectional Voice'}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] mt-1">
                  {isAr
                    ? 'الكونسيرج الصوتي المباشر'
                    : 'Lumière Live Voice Concierge'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                  {isAr
                    ? 'تحدث بشكل طبيعي بالعربية أو الإنجليزية كما لو كنت تتصل بالاستقبال مباشرة. يمكنك مقاطعة المساعد في أي لحظة.'
                    : 'Speak naturally in English or Arabic just like calling the front desk. Supports instant natural barge-in and live bilingual transcription.'}
                </p>
              </div>

              {/* Voice Selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="live-voice-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {isAr ? 'نبرة صوت الكونسيرج' : 'Concierge Voice Profile'}
                </label>
                <select
                  id="live-voice-select"
                  disabled={callState === 'live' || callState === 'connecting'}
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  className="w-full h-11 px-3.5 text-sm text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md disabled:opacity-60 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                >
                  <option value="Zephyr">Zephyr — Warm & Poised</option>
                  <option value="Aoede">Aoede — Classic Hospitality</option>
                  <option value="Kore">Kore — Crisp & Clear</option>
                  <option value="Puck">Puck — Bright & Energetic</option>
                  <option value="Charon">Charon — Deep & Calm</option>
                </select>
              </div>

              {/* Acoustic Gold & Lavender Visualizer Console */}
              <div className="py-7 px-4 flex flex-col items-center justify-center bg-gradient-to-b from-[#1D153E] via-[#171130] to-[#120D25] border border-[#C8A253]/30 rounded-xl space-y-4 shadow-inner">
                <div className="flex items-end justify-center gap-2 h-14">
                  {[0.38, 0.72, 1, 0.82, 0.56, 0.92, 0.46].map(
                    (weight, idx) => {
                      const barHeight =
                        callState === 'live'
                          ? Math.max(
                              12,
                              Math.round((0.2 + micLevel * weight) * 50)
                            )
                          : 10;
                      return (
                        <span
                          key={idx}
                          style={{ height: `${barHeight}px` }}
                          className={`w-1.5 rounded-full transition-all duration-75 ${
                            callState === 'live'
                              ? 'bg-gradient-to-t from-[#8B6CE8] to-[#EED39A]'
                              : 'bg-white/25'
                          }`}
                        />
                      );
                    }
                  )}
                </div>
                <p className="text-xs font-medium text-[#F5E3BA]">
                  {callState === 'idle' &&
                    (isAr
                      ? 'جاهز لبدء المكالمة الصوتية'
                      : 'Ready to start live voice session')}
                  {callState === 'connecting' &&
                    (isAr
                      ? 'جارٍ فتح قناة الصوت المباشر...'
                      : 'Connecting live audio channel...')}
                  {callState === 'live' &&
                    (isMuted
                      ? isAr
                        ? 'الميكروفون مكتوم'
                        : 'Microphone muted'
                      : isAr
                        ? 'المكالمة نشطة — تفضل بالتحدث الآن'
                        : 'Live — speak naturally now')}
                  {callState === 'error' &&
                    (isAr ? 'انتهى الاتصال بسبب خطأ' : 'Connection interrupted')}
                </p>
              </div>

              {voiceError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-3 py-2"
                >
                  {voiceError}
                </p>
              )}

              {/* Primary Call Action Buttons */}
              <div className="flex items-center gap-3">
                {callState !== 'live' && callState !== 'connecting' ? (
                  <button
                    type="button"
                    onClick={() => void startLiveVoiceCall()}
                    className="luxury-btn-gold flex-1 h-12 inline-flex items-center justify-center gap-2 text-sm font-semibold rounded-md cursor-pointer"
                  >
                    <Phone className="w-4 h-4" />
                    <span>
                      {isAr
                        ? 'بدء المحادثة الصوتية المباشرة'
                        : 'Start Live Voice Call'}
                    </span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={toggleMute}
                      className="h-12 px-4 inline-flex items-center justify-center gap-2 text-xs font-medium text-[#1F1545] dark:text-[#F6F2FF] bg-[#F4F0FA] dark:bg-[#211C3D] border border-[#DDD5F0] dark:border-[#342D5C] rounded-md hover:border-[#C49B4B] transition-colors cursor-pointer"
                    >
                      {isMuted ? (
                        <MicOff className="w-4 h-4 text-red-600 dark:text-red-400" />
                      ) : (
                        <Mic className="w-4 h-4 text-[#B58C43] dark:text-[#DFBE7A]" />
                      )}
                      <span>
                        {isMuted
                          ? isAr
                            ? 'إلغاء الكتم'
                            : 'Unmute'
                          : isAr
                            ? 'كتم'
                            : 'Mute'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={endLiveVoiceCall}
                      className="flex-1 h-12 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer"
                    >
                      <PhoneOff className="w-4 h-4" />
                      <span>{isAr ? 'إنهاء المكالمة' : 'End Voice Call'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Live Transcript Panel */}
          <section className="lg:col-span-7 luxury-panel rounded-xl overflow-hidden flex flex-col min-h-[460px] lg:h-[580px]">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
            <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex items-center justify-between">
              <h3 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {isAr ? 'النص الفوري للمكالمة' : 'Live Call Transcript'}
              </h3>
              <span className="font-mono text-xs text-[#9A7431] dark:text-[#DFBE7A]">
                16kHz → 24kHz PCM
              </span>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {transcripts.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                  {isAr
                    ? 'اضغط "بدء المحادثة الصوتية المباشرة" وتحدث بالميكروفون ليظهر النص الفوري لكلامك ورد الكونسيرج هنا.'
                    : 'Press "Start Live Voice Call" and speak into your microphone. Both your words and the concierge’s spoken replies will transcribe here in real time.'}
                </div>
              ) : (
                transcripts.map((item) => {
                  const isUser = item.speaker === 'user';
                  return (
                    <div
                      key={item.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        {isUser
                          ? user.name
                          : isAr
                            ? 'الكونسيرج الصوتي'
                            : 'Lumière Voice'}
                      </span>
                      <div
                        className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                          isUser
                            ? 'bg-gradient-to-br from-[#271C52] to-[#3B2A78] dark:from-[#5D44B8] dark:to-[#7459D4] text-white'
                            : 'bg-[#FAF8FD] dark:bg-[#18142E] text-slate-800 dark:text-slate-100 border border-[#E6DFF4] dark:border-[#2E2850]'
                        }`}
                      >
                        {item.text}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={transcriptEndRef} />
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
