import { TRANSLATIONS, type Language } from '../i18n/translations';
import type { Priority, Sentiment, TicketStatus } from '../types';

export function formatClockTime(iso: string, lang: Language = 'en'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(lang === 'ar' ? 'ar-EG' : undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string, lang: Language = 'en'): string {
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 45) return TRANSLATIONS[lang].time.justNow;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === 'ar' ? `منذ ${diffMin} د` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return lang === 'ar'
      ? `منذ ${diffHr} س ${diffMin % 60} د`
      : `${diffHr}h ${diffMin % 60}m ago`;
  }
  const diffDays = Math.floor(diffHr / 24);
  return lang === 'ar' ? `منذ ${diffDays} يوم` : `${diffDays}d ago`;
}

export function formatSlaCountdown(
  slaDeadlineIso: string,
  status: TicketStatus,
  resolvedAtIso: string | null,
  lang: Language = 'en'
): { label: string; tone: 'nominal' | 'warning' | 'overdue' | 'closed' } {
  const t = TRANSLATIONS[lang].time;
  const deadlineMs = new Date(slaDeadlineIso).getTime();

  if (status === 'Resolved' || status === 'Verified') {
    const resolvedMs = resolvedAtIso
      ? new Date(resolvedAtIso).getTime()
      : Date.now();
    const met = resolvedMs <= deadlineMs;
    return {
      label: met ? t.slaMet : t.resolvedLate,
      tone: met ? 'closed' : 'warning',
    };
  }

  const remainingMs = deadlineMs - Date.now();
  const remainingMins = Math.ceil(remainingMs / 60_000);

  if (remainingMs <= 0) {
    const overdueMins = Math.max(1, Math.floor(Math.abs(remainingMs) / 60_000));
    return {
      label:
        lang === 'ar'
          ? `${t.overdue} ${overdueMins} د`
          : `${t.overdue} ${overdueMins}m`,
      tone: 'overdue',
    };
  }
  if (remainingMins <= 5) {
    return {
      label:
        lang === 'ar'
          ? `${remainingMins} د ${t.remaining}`
          : `${remainingMins}m ${t.remaining}`,
      tone: 'warning',
    };
  }
  return {
    label:
      lang === 'ar'
        ? `${remainingMins} د ${t.remaining}`
        : `${remainingMins}m ${t.remaining}`,
    tone: 'nominal',
  };
}

export function getPriorityTextClass(priority: Priority): string {
  switch (priority) {
    case 'Urgent':
      return 'text-red-700 dark:text-red-400 font-semibold';
    case 'High':
      return 'text-amber-700 dark:text-amber-400 font-semibold';
    case 'Medium':
      return 'text-[#4C3B8B] dark:text-[#C4B5FD] font-medium';
    case 'Low':
      return 'text-slate-600 dark:text-slate-400 font-medium';
  }
}

export function getSentimentTextClass(sentiment: Sentiment): string {
  switch (sentiment) {
    case 'Angry':
      return 'text-red-700 dark:text-red-400 font-semibold';
    case 'Frustrated':
      return 'text-amber-700 dark:text-amber-400 font-semibold';
    case 'Positive':
      return 'text-emerald-700 dark:text-emerald-400 font-medium';
    case 'Neutral':
      return 'text-slate-600 dark:text-slate-400 font-medium';
  }
}

export function getStatusTextClass(status: TicketStatus): string {
  switch (status) {
    case 'Pending':
      return 'text-amber-700 dark:text-amber-400 font-medium';
    case 'Assigned':
      return 'text-indigo-700 dark:text-indigo-300 font-medium';
    case 'In Progress':
      return 'text-[#4C3B8B] dark:text-[#C4B5FD] font-semibold';
    case 'Resolved':
      return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    case 'Verified':
      return 'text-emerald-800 dark:text-emerald-300 font-semibold';
  }
}
