import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Crown,
  ExternalLink,
  Globe,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  ROOM_TYPE_LABELS,
  STATUS_LABELS,
  TRANSLATIONS,
  type Language,
} from '../i18n/translations';
import {
  TICKET_STATUSES,
  type ChatMessage,
  type GroundingSource,
  type GuestPortalResponse,
  type Room,
  type Ticket,
} from '../types';
import { apiFetch } from '../utils/apiClient';
import { useAudioTranscriber } from '../utils/audioTranscribe';
import {
  formatClockTime,
  formatRelativeTime,
  formatSlaCountdown,
  getPriorityTextClass,
  getStatusTextClass,
} from '../utils/formatters';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface GuestConciergePageProps {
  roomNumber: string;
  lang: Language;
  onNavigateToServices: () => void;
}

export function GuestConciergePage({
  roomNumber,
  lang,
  onNavigateToServices,
}: GuestConciergePageProps) {
  const t = TRANSLATIONS[lang].guest;
  const isAr = lang === 'ar';
  const [room, setRoom] = useState<Room | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);

  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [reopenTicketId, setReopenTicketId] = useState<number | null>(null);
  const [reopenFeedback, setReopenFeedback] = useState('');
  const [mobileTab, setMobileTab] = useState<'chat' | 'requests'>('chat');
  const [webSearchMode, setWebSearchMode] = useState(false);
  const [messageSources, setMessageSources] = useState<
    Record<number, GroundingSource[]>
  >({});

  const transcriber = useAudioTranscriber(lang);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const fetchGuestData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiFetch(
          `/api/guest/${encodeURIComponent(roomNumber)}`
        );
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(payload.error || 'Unable to load guest suite portal.');
        }
        const data = (await res.json()) as GuestPortalResponse;
        setRoom(data.room);
        setMessages(data.chat_history);
        setTickets(data.tickets);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Unable to load guest portal.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [roomNumber]
  );

  useEffect(() => {
    void fetchGuestData(false);
    const interval = setInterval(() => {
      void fetchGuestData(true);
    }, 6000);
    return () => clearInterval(interval);
  }, [fetchGuestData]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  async function handleSendMessage(messageText: string) {
    const trimmed = messageText.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setSendError(null);
    setInput('');

    const tempId = -Date.now();
    const optimisticMsg: ChatMessage = {
      id: tempId,
      room_number: roomNumber,
      sender: 'guest',
      content: trimmed,
      linked_ticket_id: null,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      if (webSearchMode) {
        const res = await apiFetch('/api/ai/search', {
          method: 'POST',
          body: JSON.stringify({ query: trimmed, language: lang }),
        });
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
          answer?: string;
          sources?: GroundingSource[];
        };
        if (!res.ok || !payload.answer) {
          throw new Error(
            payload.error || 'Live web search could not answer right now.'
          );
        }
        const replyId = -Date.now() - 1;
        const aiSearchMsg: ChatMessage = {
          id: replyId,
          room_number: roomNumber,
          sender: 'ai',
          content: payload.answer,
          linked_ticket_id: null,
          timestamp: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, aiSearchMsg]);
        if (payload.sources && payload.sources.length > 0) {
          setMessageSources((prev) => ({
            ...prev,
            [replyId]: payload.sources!,
          }));
        }
        return;
      }

      const res = await apiFetch(
        `/api/guest/${encodeURIComponent(roomNumber)}/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: trimmed, language: lang }),
        }
      );

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        guest_message?: ChatMessage;
        ai_message?: ChatMessage;
        ticket?: Ticket | null;
      };

      if (!res.ok) {
        throw new Error(
          payload.error || 'Concierge service could not process your message.'
        );
      }

      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        const next = [...withoutTemp];
        if (payload.guest_message) next.push(payload.guest_message);
        if (payload.ai_message) next.push(payload.ai_message);
        return next;
      });

      if (payload.ticket) {
        setTickets((prev) => [payload.ticket!, ...prev]);
      }
      setLastFailedMessage(null);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput(trimmed);
      setLastFailedMessage(trimmed);
      setSendError(
        err instanceof Error ? err.message : 'Unable to send message.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleMicDictate() {
    if (transcriber.recording) {
      const text = await transcriber.stopAndTranscribe();
      if (text) {
        setInput((prev) => (prev ? `${prev} ${text}` : text));
      }
    } else {
      await transcriber.startRecording();
    }
  }

  async function handleVerifyTicket(
    ticketId: number,
    satisfied: boolean,
    feedback?: string
  ) {
    setVerifyingId(ticketId);
    try {
      const res = await apiFetch(`/api/tickets/${ticketId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ satisfied, feedback }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(payload.error || 'Unable to update ticket verification.');
      }
      setReopenTicketId(null);
      setReopenFeedback('');
      await fetchGuestData(true);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Verification request failed.'
      );
    } finally {
      setVerifyingId(null);
    }
  }

  if (loading) {
    return (
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="h-44 luxury-panel rounded-xl animate-pulse mb-6" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-[580px] luxury-panel rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-[580px] luxury-panel rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="luxury-panel rounded-xl p-8">
          <AlertCircle className="w-8 h-8 text-red-600 dark:text-red-400 mx-auto mb-3" />
          <h1 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] mb-2">
            {t.unavailableTitle}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
            {error || `Room ${roomNumber} could not be located.`}
          </p>
          <button
            type="button"
            onClick={() => void fetchGuestData(false)}
            className="luxury-btn-primary px-4 py-2 text-sm font-medium text-white rounded-md cursor-pointer"
          >
            {t.retry}
          </button>
        </div>
      </div>
    );
  }

  const activeCount = tickets.filter(
    (tkt) => tkt.status !== 'Verified' && tkt.status !== 'Resolved'
  ).length;
  const resolvedAwaitingVerify = tickets.filter(
    (tkt) => tkt.status === 'Resolved'
  ).length;
  const localizedRoomType = ROOM_TYPE_LABELS[lang][room.room_type];

  return (
    <main className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-20 md:pb-8 animate-luxury-enter">
      {/* Cinematic 5-Star Penthouse Suite Residence Hero Banner */}
      <LuxuryMediaFrame
        src={HOTEL_MEDIA.royalSuite}
        alt={
          isAr
            ? 'جناح بنتهاوس فاخر في فندق لوميير يطل على باريس وقت الغسق'
            : 'Lumière luxury Parisian penthouse suite overlooking illuminated Paris skyline at twilight'
        }
        kenBurns
        scrim="hero"
        className="rounded-xl mb-6 shadow-[0_22px_54px_-22px_rgba(24,16,52,0.55)]"
      >
        <div className="relative z-10 px-6 sm:px-8 py-6 sm:py-8 text-white">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-2">
              <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[#EED39A]">
                {t.kicker}
              </p>
              <h1 className="font-display text-3xl sm:text-[42px] font-semibold text-white leading-[1.1] drop-shadow-sm">
                {t.welcome} {room.guest_name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-white/85 pt-1">
                <span className="font-mono font-semibold text-[#F6E3B7]">
                  {localizedRoomType} #{room.room_number}
                </span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span>
                  {t.floor} {room.floor}
                </span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span className="font-mono tabular-nums">
                  {t.stay} {room.check_in} – {room.check_out}
                </span>
                {room.vip_status && (
                  <>
                    <span aria-hidden="true" className="text-white/45">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#F1D28C]">
                      <Crown className="w-3.5 h-3.5" />
                      <span>{t.vipMember}</span>
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-4 lg:pt-0 border-t lg:border-t-0 border-white/15">
              <div className="flex items-center gap-5 bg-[#120D26]/55 backdrop-blur-md border border-white/15 rounded-lg px-4 py-2.5">
                <div>
                  <div className="text-[11px] text-white/70">
                    {t.activeRequests}
                  </div>
                  <div className="font-mono text-xl font-semibold text-white tabular-nums">
                    {activeCount}
                  </div>
                </div>
                <div className="h-8 w-px bg-white/15" aria-hidden="true" />
                <div>
                  <div className="text-[11px] text-white/70">
                    {t.readyToVerify}
                  </div>
                  <div
                    className={`font-mono text-xl font-semibold tabular-nums ${
                      resolvedAwaitingVerify > 0
                        ? 'text-emerald-300'
                        : 'text-white'
                    }`}
                  >
                    {resolvedAwaitingVerify}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onNavigateToServices}
                className="luxury-btn-gold h-11 px-5 inline-flex items-center gap-2 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t.browseAllServices}</span>
              </button>
            </div>
          </div>
        </div>
      </LuxuryMediaFrame>

      {/* Mobile Tab Switcher */}
      <div className="flex lg:hidden items-center gap-1 p-1 bg-[#EBE5F7] dark:bg-[#191530] rounded-lg mb-4">
        <button
          type="button"
          onClick={() => setMobileTab('chat')}
          className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            mobileTab === 'chat'
              ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {t.conciergeTab}
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('requests')}
          className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            mobileTab === 'requests'
              ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {t.requestsTab} ({tickets.length})
        </button>
      </div>

      {/* Main 2-Column Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Private AI Concierge Salon */}
        <section
          className={`lg:col-span-7 luxury-panel rounded-xl overflow-hidden flex flex-col min-h-[600px] lg:h-[calc(100vh-290px)] lg:min-h-[560px] ${
            mobileTab === 'requests' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />

          <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {t.chatTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.chatSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWebSearchMode((prev) => !prev)}
              className={`h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                webSearchMode
                  ? 'luxury-btn-primary text-white border-transparent'
                  : 'bg-[#F9F7FD] dark:bg-[#0F0D1E] text-[#1F1545] dark:text-[#ECE6FF] border-[#DDD5F0] dark:border-[#342D5C] hover:border-[#C49B4B]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>
                {webSearchMode
                  ? isAr
                    ? 'بحث ويب مباشر: مفعّل'
                    : 'Live Web Search: ON'
                  : isAr
                    ? 'بحث Google المباشر'
                    : 'Web Search'}
              </span>
            </button>
          </div>

          {/* Message Stream */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {messages.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                {t.emptyChat}
              </div>
            ) : (
              messages.map((msg) => {
                const isGuest = msg.sender === 'guest';
                const isStaff = msg.sender === 'staff';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isGuest ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {isGuest
                          ? room.guest_name
                          : isStaff
                            ? t.hotelTeam
                            : t.lumiereConcierge}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatClockTime(msg.timestamp, lang)}
                      </span>
                      {msg.linked_ticket_id && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[#9A7431] dark:text-[#DFBE7A] font-semibold">
                            {t.ticketPrefix} #{msg.linked_ticket_id}
                          </span>
                        </>
                      )}
                    </div>
                    <div
                      className={`max-w-[88%] sm:max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line ${
                        isGuest
                          ? 'bg-gradient-to-br from-[#271C52] to-[#3B2A78] dark:from-[#5D44B8] dark:to-[#7459D4] text-white shadow-sm'
                          : isStaff
                            ? 'bg-[#F5F1FC] dark:bg-[#1E1938] text-slate-800 dark:text-slate-100 border border-[#DFD5F2] dark:border-[#362E60]'
                            : 'bg-white/95 dark:bg-[#18142E] text-slate-800 dark:text-slate-100 border border-[#E6DFF4] dark:border-[#2E2850] shadow-[0_2px_10px_-6px_rgba(36,27,75,0.12)]'
                      }`}
                    >
                      {msg.content}
                      {messageSources[msg.id] &&
                        messageSources[msg.id].length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-[#ECE8F7] dark:border-[#2B2749] flex flex-wrap gap-1.5">
                            {messageSources[msg.id].map((src) => (
                              <a
                                key={src.uri}
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[#271C52] dark:text-[#DDD6FE] bg-[#F4F0FA] dark:bg-[#242044] hover:underline px-2 py-0.5 rounded"
                              >
                                <span className="truncate max-w-[180px]">
                                  {src.title}
                                </span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>
                );
              })
            )}

            {sending && (
              <div className="flex flex-col items-start">
                <span className="text-[11px] font-medium text-[#9A7431] dark:text-[#DFBE7A] mb-1.5">
                  {t.thinkingLabel}
                </span>
                <div className="rounded-xl px-4 py-3 border border-[#E4DCF4] dark:border-[#2E2850] bg-[#F9F7FD] dark:bg-[#18142E] text-sm text-slate-600 dark:text-slate-300 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B58C43] dark:text-[#DFBE7A]" />
                  <span>{t.thinkingBody}</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick-Action Suggestion Prompts */}
          <div className="px-6 pt-3 pb-2.5 border-t border-[#ECE8F7] dark:border-[#262242] bg-[#FAF8FD]/85 dark:bg-[#100D21]/75">
            <div className="flex flex-wrap gap-2">
              {t.quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSendMessage(prompt)}
                  className="px-3 py-1.5 text-xs font-medium text-[#1F1545] dark:text-[#E8E2FA] bg-white dark:bg-[#1B1735] border border-[#DFD6F2] dark:border-[#342D5C] rounded-md hover:border-[#C49B4B] dark:hover:border-[#DFBE7A] hover:-translate-y-0.5 disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          {(sendError || transcriber.error) && (
            <div
              role="alert"
              className="mx-6 mt-2 px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-center justify-between gap-2"
            >
              <span className="flex-1">{sendError || transcriber.error}</span>
              <div className="flex items-center gap-2 shrink-0">
                {sendError && lastFailedMessage && !sending && (
                  <button
                    type="button"
                    onClick={() => void handleSendMessage(lastFailedMessage)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isAr ? 'إعادة المحاولة' : 'Retry'}</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss error"
                  onClick={() => {
                    setSendError(null);
                    setLastFailedMessage(null);
                    transcriber.clearError();
                  }}
                  className="text-red-700 dark:text-red-300 cursor-pointer"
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
              void handleSendMessage(input);
            }}
            className="p-4 sm:px-6 border-t border-[#E7E0F4] dark:border-[#2B254A] flex items-center gap-2.5"
          >
            <button
              type="button"
              disabled={sending || transcriber.transcribing}
              onClick={() => void handleMicDictate()}
              aria-label={
                transcriber.recording
                  ? 'Stop recording and transcribe'
                  : 'Record voice message'
              }
              className={`h-11 w-11 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                transcriber.recording
                  ? 'bg-red-600 text-white border-red-600 animate-pulse'
                  : 'bg-[#F9F7FD] dark:bg-[#0F0D1E] text-[#1F1545] dark:text-[#ECE6FF] border-[#DDD5F0] dark:border-[#2F2952] hover:border-[#C49B4B]'
              }`}
            >
              {transcriber.transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : transcriber.recording ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder={
                webSearchMode
                  ? isAr
                    ? 'اسأل بحث Google المباشر (طقس، مطاعم قريبة، رحلات)...'
                    : 'Ask Live Web Search (local weather, restaurants, flights)...'
                  : `${t.placeholderPrefix} ${localizedRoomType} #${room.room_number}...`
              }
              className="flex-1 h-11 px-4 text-sm text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0F0D1E] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || input.trim().length === 0}
              className="luxury-btn-primary h-11 px-5 inline-flex items-center gap-2 text-sm font-medium text-white rounded-md disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4 text-[#EAD29D]" />
              <span>{t.send}</span>
            </button>
          </form>
        </section>

        {/* Right: Live Suite Request Tracker */}
        <section
          className={`lg:col-span-5 luxury-panel rounded-xl overflow-hidden flex flex-col min-h-[600px] lg:h-[calc(100vh-290px)] lg:min-h-[560px] ${
            mobileTab === 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />

          <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {t.trackerTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.trackerSubtitle} {localizedRoomType} #{room.room_number}
              </p>
            </div>
            <span className="font-mono text-xs text-[#9A7431] dark:text-[#DFBE7A] font-medium tabular-nums">
              {tickets.length}{' '}
              {tickets.length === 1 ? t.requestSingular : t.requestPlural}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#ECE8F7] dark:divide-[#262242]">
            {tickets.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {t.noRequestsTitle}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  {t.noRequestsBody}
                </p>
              </div>
            ) : (
              tickets.map((ticket) => {
                const currentStepIndex = TICKET_STATUSES.indexOf(ticket.status);
                const sla = formatSlaCountdown(
                  ticket.sla_deadline,
                  ticket.status,
                  ticket.resolved_at,
                  lang
                );
                const isReopenOpen = reopenTicketId === ticket.id;

                return (
                  <article
                    key={ticket.id}
                    className="p-6 space-y-3.5 hover:bg-[#FAF7FE]/60 dark:hover:bg-[#191532]/50 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono font-semibold text-[#1F1545] dark:text-[#ECE6FF] tabular-nums">
                          #{ticket.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {DEPARTMENT_LABELS[lang][ticket.department]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={getPriorityTextClass(ticket.priority)}>
                          {PRIORITY_LABELS[lang][ticket.priority]}
                        </span>
                        {ticket.is_escalated && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-red-700 dark:text-red-400 font-semibold">
                              {t.managerEscalated}
                            </span>
                          </>
                        )}
                      </div>
                      <span className="font-mono text-[11px] tabular-nums">
                        {formatRelativeTime(ticket.created_at, lang)}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF] leading-snug">
                        {ticket.ai_summary}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <span className={getStatusTextClass(ticket.status)}>
                          {t.statusLabel}: {STATUS_LABELS[lang][ticket.status]}
                        </span>
                        {ticket.assigned_staff && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {t.attendantLabel}: {ticket.assigned_staff}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                            sla.tone === 'overdue'
                              ? 'text-red-700 dark:text-red-400 font-semibold'
                              : sla.tone === 'warning'
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {sla.label}
                        </span>
                      </div>
                    </div>

                    {/* 5-Stage Gold & Amethyst Lifecycle Stepper */}
                    <div
                      aria-label={`Ticket ${ticket.id} progress`}
                      className="grid grid-cols-5 gap-1.5 pt-1"
                    >
                      {TICKET_STATUSES.map((step, idx) => {
                        const completed = idx <= currentStepIndex;
                        const isCurrent = idx === currentStepIndex;
                        return (
                          <div key={step} className="space-y-1">
                            <div
                              className={`h-1.5 rounded-full transition-colors ${
                                completed
                                  ? ticket.status === 'Verified'
                                    ? 'bg-emerald-600 dark:bg-emerald-400'
                                    : 'bg-gradient-to-r from-[#6347C2] to-[#C8A253] dark:from-[#8B6CE8] dark:to-[#E2C07D]'
                                  : 'bg-[#E8E2F4] dark:bg-[#292447]'
                              }`}
                            />
                            <div
                              className={`text-[10px] truncate ${
                                isCurrent
                                  ? 'font-semibold text-[#1F1545] dark:text-[#F6F2FF]'
                                  : completed
                                    ? 'text-slate-600 dark:text-slate-300'
                                    : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {STATUS_LABELS[lang][step]}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {ticket.status === 'Resolved' && (
                      <div className="pt-2 space-y-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={verifyingId === ticket.id}
                            onClick={() =>
                              void handleVerifyTicket(ticket.id, true)
                            }
                            className="luxury-btn-primary h-10 px-4 inline-flex items-center gap-2 text-xs font-medium text-white rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-4 h-4 text-[#EAD29D]" />
                            <span>
                              {verifyingId === ticket.id
                                ? t.verifying
                                : t.confirmVerify}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={verifyingId === ticket.id}
                            onClick={() =>
                              setReopenTicketId(isReopenOpen ? null : ticket.id)
                            }
                            className="h-10 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#1E1A38] border border-[#DDD5F0] dark:border-[#342F5C] rounded-md hover:border-red-400 hover:text-red-700 dark:hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t.needFollowUp}</span>
                          </button>
                        </div>

                        {isReopenOpen && (
                          <div className="p-3.5 bg-[#F9F7FD] dark:bg-[#0F0D1E] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md space-y-2.5">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                              {t.reopenPrompt}
                            </label>
                            <textarea
                              rows={2}
                              value={reopenFeedback}
                              onChange={(e) =>
                                setReopenFeedback(e.target.value)
                              }
                              placeholder={t.reopenPlaceholder}
                              className="w-full px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-[#16132B] border border-[#DDD5F0] dark:border-[#322D59] rounded-md focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={verifyingId === ticket.id}
                                onClick={() =>
                                  void handleVerifyTicket(
                                    ticket.id,
                                    false,
                                    reopenFeedback
                                  )
                                }
                                className="h-9 px-3.5 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 cursor-pointer"
                              >
                                {t.reopenSubmit}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReopenTicketId(null);
                                  setReopenFeedback('');
                                }}
                                className="h-9 px-3 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              >
                                {t.cancel}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {ticket.status === 'Verified' && (
                      <div className="pt-1 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t.verifiedClosed}</span>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
