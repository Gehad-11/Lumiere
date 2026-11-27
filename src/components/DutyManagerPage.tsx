import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  KeyRound,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  SENTIMENT_LABELS,
  TRANSLATIONS,
  type Language,
  type ThemeMode,
} from '../i18n/translations';
import type {
  AuthUser,
  ManagerOverviewResponse,
  Sentiment,
  Ticket,
} from '../types';
import { apiFetch } from '../utils/apiClient';
import { DepartmentHeatmap } from './DepartmentHeatmap';
import {
  formatClockTime,
  formatRelativeTime,
  formatSlaCountdown,
  getPriorityTextClass,
  getSentimentTextClass,
} from '../utils/formatters';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface DutyManagerPageProps {
  currentUser: AuthUser;
  refreshSignal: number;
  theme: ThemeMode;
  lang: Language;
  onLoadingChange: (loading: boolean) => void;
  onUrgentCountChange: (count: number) => void;
}

const SENTIMENT_COLORS: Record<Sentiment, string> = {
  Positive: '#15803D',
  Neutral: '#8577A8',
  Frustrated: '#C48B28',
  Angry: '#C82838',
};

export function DutyManagerPage({
  currentUser,
  refreshSignal,
  theme,
  lang,
  onLoadingChange,
  onUrgentCountChange,
}: DutyManagerPageProps) {
  const t = TRANSLATIONS[lang].manager;
  const isDark = theme === 'dark';
  const isAr = lang === 'ar';

  const [data, setData] = useState<ManagerOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [notifyGuest, setNotifyGuest] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [resettingStaffId, setResettingStaffId] = useState<number | null>(null);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const fetchOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      onLoadingChange(true);
      try {
        const res = await apiFetch('/api/manager/overview');
        if (!res.ok) {
          throw new Error('Unable to load Duty Manager overview.');
        }
        const payload = (await res.json()) as ManagerOverviewResponse;
        setData(payload);
        onUrgentCountChange(payload.kpis.urgent_count);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Unable to load overview.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
        onLoadingChange(false);
      }
    },
    [onLoadingChange, onUrgentCountChange]
  );

  useEffect(() => {
    void fetchOverview(false);
    const interval = setInterval(() => {
      void fetchOverview(true);
    }, 8000);
    return () => clearInterval(interval);
  }, [fetchOverview, refreshSignal]);

  async function handleManagerResolve() {
    if (!selectedTicket) return;
    if (!resolutionNotes.trim()) {
      setModalError(t.modalRequiredErr);
      return;
    }

    setSubmitting(true);
    setModalError(null);
    try {
      const res = await apiFetch(
        `/api/manager/escalations/${selectedTicket.id}/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resolution_notes: resolutionNotes.trim(),
            notify_guest: notifyGuest,
            manager_name: currentUser.name,
          }),
        }
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'Unable to resolve escalation.');
      }

      setSelectedTicket(null);
      setResolutionNotes('');
      await fetchOverview(true);
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Override request failed.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetStaffAccess(staffId: number, staffName: string) {
    setResettingStaffId(staffId);
    setAccessNotice(null);
    try {
      const res = await apiFetch(
        `/api/manager/staff/${staffId}/reset-access`,
        {
          method: 'POST',
        }
      );
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(payload.error || 'Unable to reset staff access.');
      }
      setAccessNotice(
        isAr
          ? `تم إعادة تعيين كلمة مرور ${staffName}. يمكنه الآن إنشاء كلمة مرور جديدة عند الدخول التالي.`
          : `Access reset for ${staffName}. They can set a new shift password on next sign-in.`
      );
      await fetchOverview(true);
    } catch (err) {
      setAccessNotice(
        err instanceof Error ? err.message : 'Unable to reset staff access.'
      );
    } finally {
      setResettingStaffId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="h-36 luxury-panel rounded-xl animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 luxury-panel rounded-xl animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 luxury-panel rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="luxury-panel rounded-xl p-8">
          <p className="text-sm text-red-700 dark:text-red-400 mb-4">
            {error || 'Command Center data unavailable.'}
          </p>
          <button
            type="button"
            onClick={() => void fetchOverview(false)}
            className="luxury-btn-primary h-10 px-4 text-xs font-medium text-white rounded-md cursor-pointer"
          >
            {t.retry}
          </button>
        </div>
      </div>
    );
  }

  const sentimentTotal = data.sentiment_distribution.reduce(
    (acc, item) => acc + item.count,
    0
  );

  const chartWorkloadData = data.department_workload.map((row) => ({
    ...row,
    label: DEPARTMENT_LABELS[lang][row.department],
  }));

  const chartSentimentData = data.sentiment_distribution.map((row) => ({
    ...row,
    label: SENTIMENT_LABELS[lang][row.sentiment],
  }));

  const tooltipStyle = {
    backgroundColor: isDark ? '#16122B' : '#FFFFFF',
    borderColor: isDark ? '#3B3266' : '#DFD6F2',
    color: isDark ? '#F6F2FF' : '#1F1545',
    borderRadius: '8px',
    fontSize: '12px',
  };

  return (
    <main className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-20 md:pb-10 space-y-6 animate-luxury-enter">
      {/* Executive Palace Command Header */}
      <LuxuryMediaFrame
        src={HOTEL_MEDIA.grandLobby}
        alt={
          isAr
            ? 'بهو فندق لوميير الملكي لمركز قيادة مدير المناوبة'
            : 'Lumière Grand Palace lobby executive command backdrop'
        }
        scrim="subtle"
        className="rounded-xl shadow-[0_18px_46px_-22px_rgba(24,16,52,0.52)]"
      >
        <div className="relative z-10 px-6 sm:px-8 py-6 text-white flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[#EED39A]">
              {t.kicker}
            </p>
            <h1 className="font-display text-3xl sm:text-[40px] font-semibold text-white mt-1 leading-tight drop-shadow-sm">
              {t.title}
            </h1>
          </div>
          <div className="bg-[#120D26]/60 backdrop-blur-md border border-white/20 rounded-lg px-4 py-2.5 text-xs text-white/90 font-mono tabular-nums">
            <span>{t.dutyManagerShift}</span>
            <span className="mx-2 text-white/40">·</span>
            <span>{t.slaCompliance}</span>{' '}
            <strong className="text-[#F1D28C] font-semibold">
              {data.kpis.sla_compliance_pct}%
            </strong>
          </div>
        </div>
      </LuxuryMediaFrame>

      {/* Executive 4-Column KPI Strip */}
      <section
        aria-label="Executive key performance indicators"
        className="luxury-panel rounded-xl overflow-hidden"
      >
        <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#ECE8F7] dark:divide-[#262242]">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.openTickets}
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] tabular-nums">
                {data.kpis.total_open_tickets}
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {t.ofTotal} {data.kpis.total_tickets} {t.totalSuffix}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {t.openDesc}
            </p>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.urgentEscalated}
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span
                className={`font-mono text-3xl font-semibold tabular-nums ${
                  data.kpis.active_escalations > 0 || data.kpis.urgent_count > 0
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {data.kpis.active_escalations}
              </span>
              <span className="font-mono text-xs text-red-700 dark:text-red-400 tabular-nums">
                {data.kpis.urgent_count} {t.urgentSuffix}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {t.urgentDesc}
            </p>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.avgResolution}
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] tabular-nums">
                {data.kpis.avg_resolution_mins}m
              </span>
              <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                SLA {data.kpis.sla_compliance_pct}%
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {t.avgDesc}
            </p>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.sentimentIndex}
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] tabular-nums">
                {data.kpis.guest_sentiment_score}
                <span className="text-base text-slate-400 font-normal">/100</span>
              </span>
              <span className="text-xs font-semibold text-[#9A7431] dark:text-[#DFBE7A]">
                {data.kpis.guest_sentiment_score >= 75
                  ? t.sentimentStrong
                  : data.kpis.guest_sentiment_score >= 55
                    ? t.sentimentWatch
                    : t.sentimentIntervention}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {t.sentimentDesc}
            </p>
          </div>
        </div>
      </section>

      {/* Live Escalation Feed */}
      <section className="luxury-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {t.escalationTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.escalationSubtitle}
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-[#9A7431] dark:text-[#DFBE7A] font-medium tabular-nums">
            {data.escalation_feed.length}{' '}
            {data.escalation_feed.length === 1 ? t.caseSingular : t.casePlural}
          </span>
        </div>

        {data.escalation_feed.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <CheckCircle2 className="w-7 h-7 text-emerald-700 dark:text-emerald-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
              {t.allNominalTitle}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t.allNominalBody}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#ECE8F7] dark:divide-[#262242]">
            {data.escalation_feed.map((ticket) => {
              const sla = formatSlaCountdown(
                ticket.sla_deadline,
                ticket.status,
                ticket.resolved_at,
                lang
              );
              const isResolved = ticket.status === 'Resolved';
              return (
                <div
                  key={ticket.id}
                  className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#FAF7FE]/70 dark:hover:bg-[#1C1838]/60 transition-colors"
                >
                  <div className="space-y-1.5 max-w-3xl">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-mono font-semibold text-[#1F1545] dark:text-[#F6F2FF] tabular-nums">
                        {TRANSLATIONS[lang].staff.roomPrefix}{' '}
                        {ticket.room_number}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {ticket.guest_name}
                      </span>
                      {ticket.vip_status && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#9A7431] dark:text-[#E5C175]">
                            <Crown className="w-3 h-3" />
                            <span>VIP</span>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{DEPARTMENT_LABELS[lang][ticket.department]}</span>
                      <span aria-hidden="true">·</span>
                      <span className={getPriorityTextClass(ticket.priority)}>
                        {PRIORITY_LABELS[lang][ticket.priority]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={getSentimentTextClass(ticket.sentiment)}>
                        {SENTIMENT_LABELS[lang][ticket.sentiment]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                          sla.tone === 'overdue'
                            ? 'text-red-700 dark:text-red-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {sla.label}
                      </span>
                    </div>

                    <p className="text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                      {ticket.ai_summary}
                    </p>

                    {ticket.escalation_reason && (
                      <p className="text-xs text-red-800 dark:text-red-300 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                        <span>{ticket.escalation_reason}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {isResolved ? (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        {t.resolvedWaiting}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTicket(ticket);
                          setResolutionNotes('');
                          setModalError(null);
                        }}
                        className="luxury-btn-primary h-10 px-4 text-xs font-medium text-white rounded-md whitespace-nowrap cursor-pointer"
                      >
                        {t.interveneBtn}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* D3 Department Operational Bottleneck Heatmap */}
      {data.operations_heatmap && (
        <DepartmentHeatmap
          heatmap={data.operations_heatmap}
          lang={lang}
          theme={theme}
        />
      )}

      {/* Analytics Charts (Recharts) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 luxury-panel rounded-xl p-6 flex flex-col">
          <div className="flex flex-wrap items-end justify-between gap-2 mb-5">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                {t.workloadTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.workloadSubtitle}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#C89A46]" />
                {t.legendPending}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#6347C2]" />
                {t.legendActive}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D]" />
                {t.legendResolved}
              </span>
            </div>
          </div>

          <div className="h-[290px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartWorkloadData}
                margin={{ top: 8, right: 8, left: -18, bottom: 8 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke={isDark ? '#2B254A' : '#E6DFF4'}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: isDark ? '#CBD5E1' : '#475569', fontSize: 11 }}
                  axisLine={{ stroke: isDark ? '#322D59' : '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: isDark ? '#94A3B8' : '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar
                  dataKey="pending"
                  name={t.legendPending}
                  stackId="a"
                  fill="#C89A46"
                />
                <Bar
                  dataKey="active"
                  name={t.legendActive}
                  stackId="a"
                  fill={isDark ? '#8B6CE8' : '#6347C2'}
                />
                <Bar
                  dataKey="resolved"
                  name={t.legendResolved}
                  stackId="a"
                  fill="#15803D"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-5 luxury-panel rounded-xl p-6 flex flex-col">
          <div className="mb-4">
            <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
              {t.sentimentChartTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.sentimentChartSubtitle}
            </p>
          </div>

          <div className="h-[210px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartSentimentData}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={56}
                  outerRadius={84}
                  paddingAngle={2}
                >
                  {chartSentimentData.map((entry) => (
                    <Cell
                      key={entry.sentiment}
                      fill={SENTIMENT_COLORS[entry.sentiment]}
                    />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-auto pt-4 border-t border-[#ECE8F7] dark:border-[#262242] grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs">
            {data.sentiment_distribution.map((entry) => {
              const pct =
                sentimentTotal > 0
                  ? Math.round((entry.count / sentimentTotal) * 100)
                  : 0;
              return (
                <div
                  key={entry.sentiment}
                  className="flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{
                        backgroundColor: SENTIMENT_COLORS[entry.sentiment],
                      }}
                    />
                    {SENTIMENT_LABELS[lang][entry.sentiment]}
                  </span>
                  <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {entry.count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Live Hotel Audit Log */}
      <section className="luxury-panel rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex items-center justify-between">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
              {t.auditTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.auditSubtitle}
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {t.latestEvents} {data.audit_logs.length} {t.eventsWord}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-[#E7E0F4] dark:border-[#2B254A] bg-[#FAF8FD]/90 dark:bg-[#0E0C1D]/85 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-6 text-start whitespace-nowrap">
                  {t.colTime}
                </th>
                <th className="py-2.5 px-4 text-start whitespace-nowrap">
                  {t.colTicket}
                </th>
                <th className="py-2.5 px-4 text-start whitespace-nowrap">
                  {t.colEvent}
                </th>
                <th className="py-2.5 px-4 text-start whitespace-nowrap">
                  {t.colActor}
                </th>
                <th className="py-2.5 px-6 text-start">{t.colDetails}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE8F7] dark:divide-[#262242] text-xs">
              {data.audit_logs.map((log) => (
                <tr
                  key={log.id}
                  className="hover:bg-[#FAF7FE]/70 dark:hover:bg-[#1C1838]/60"
                >
                  <td className="py-3 px-6 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatClockTime(log.timestamp, lang)}{' '}
                    <span className="text-slate-400 dark:text-slate-500">
                      ({formatRelativeTime(log.timestamp, lang)})
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono font-medium text-[#9A7431] dark:text-[#DFBE7A] tabular-nums whitespace-nowrap">
                    {log.ticket_id ? `#${log.ticket_id}` : '—'}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap">
                    {log.action}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {log.actor}
                  </td>
                  <td className="py-3 px-6 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {log.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Staff Access Control Panel (Admin Only) */}
      {data.staff_accounts && data.staff_accounts.length > 0 && (
        <section className="luxury-panel rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E7E0F4] dark:border-[#2B254A] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-[#B58C43] dark:text-[#DFBE7A] shrink-0" />
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                  {isAr
                    ? 'إدارة دخول موظفي الأقسام'
                    : 'Staff Portal Access Control'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'متابعة حالة تفعيل حسابات الموظفين وإعادة تعيين كلمة المرور عند الحاجة.'
                    : 'Monitor department staff credential activation and reset shift passwords if needed.'}
                </p>
              </div>
            </div>
            <span className="font-mono text-xs text-[#9A7431] dark:text-[#DFBE7A] tabular-nums">
              {data.staff_accounts.filter((s) => s.is_claimed).length}/
              {data.staff_accounts.length}{' '}
              {isAr ? 'مُفعّل' : 'activated'}
            </span>
          </div>

          {accessNotice && (
            <div className="px-6 py-2.5 text-xs text-[#1F1545] dark:text-[#E9E4FF] bg-[#F4F0FA] dark:bg-[#1E1938] border-b border-[#E7E0F4] dark:border-[#2B254A]">
              {accessNotice}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-[#E7E0F4] dark:border-[#2B254A] bg-[#FAF8FD]/90 dark:bg-[#0E0C1D]/85 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-6 text-start whitespace-nowrap">
                    {isAr ? 'الموظف' : 'Staff Member'}
                  </th>
                  <th className="py-2.5 px-4 text-start whitespace-nowrap">
                    {isAr ? 'القسم' : 'Department'}
                  </th>
                  <th className="py-2.5 px-4 text-start whitespace-nowrap">
                    {isAr ? 'الدور الوظيفي' : 'Role'}
                  </th>
                  <th className="py-2.5 px-4 text-start whitespace-nowrap">
                    {isAr ? 'حالة الحساب' : 'Access Status'}
                  </th>
                  <th className="py-2.5 px-6 text-end whitespace-nowrap">
                    {isAr ? 'إجراء' : 'Action'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8F7] dark:divide-[#262242] text-xs">
                {data.staff_accounts.map((member) => (
                  <tr
                    key={member.id}
                    className="hover:bg-[#FAF7FE]/70 dark:hover:bg-[#1C1838]/60"
                  >
                    <td className="py-3 px-6 font-medium text-[#1F1545] dark:text-[#F6F2FF] whitespace-nowrap">
                      {member.name}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {DEPARTMENT_LABELS[lang][member.department]}
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {member.role}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={
                          member.is_claimed
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-amber-700 dark:text-amber-400'
                        }
                      >
                        {member.is_claimed
                          ? isAr
                            ? 'مُفعّل بكلمة مرور'
                            : 'Activated'
                          : isAr
                            ? 'بانتظار أول دخول'
                            : 'Pending First Login'}
                      </span>
                    </td>
                    <td className="py-3 px-6 text-end whitespace-nowrap">
                      {member.is_claimed ? (
                        <button
                          type="button"
                          disabled={resettingStaffId === member.id}
                          onClick={() =>
                            void handleResetStaffAccess(member.id, member.name)
                          }
                          className="h-8 px-3 text-xs font-medium text-[#1F1545] dark:text-[#ECE6FF] bg-[#F4F0FA] dark:bg-[#211C3D] border border-[#DDD5F0] dark:border-[#342D5C] rounded-md hover:border-[#C49B4B] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {resettingStaffId === member.id
                            ? isAr
                              ? 'جارٍ التحديث...'
                              : 'Resetting...'
                            : isAr
                              ? 'إعادة تعيين الدخول'
                              : 'Reset Access'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          —
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Duty Manager Intervention Modal */}
      {selectedTicket && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mgr-modal-title"
          className="fixed inset-0 z-50 bg-[#0B0818]/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#151129] border border-[#DFD6F2] dark:border-[#342C5B] rounded-xl max-w-lg w-full overflow-hidden shadow-2xl animate-luxury-enter">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#9A7431] dark:text-[#DFBE7A]">
                    {t.modalKicker} · #{selectedTicket.id}
                  </p>
                  <h3
                    id="mgr-modal-title"
                    className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] mt-0.5"
                  >
                    {t.modalTitle} {selectedTicket.room_number}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setSelectedTicket(null)}
                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#E7E0F4] dark:border-[#2B254A] rounded-md text-xs space-y-1">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  {selectedTicket.guest_name} ·{' '}
                  {DEPARTMENT_LABELS[lang][selectedTicket.department]} ·{' '}
                  <span className={getPriorityTextClass(selectedTicket.priority)}>
                    {PRIORITY_LABELS[lang][selectedTicket.priority]}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  {selectedTicket.ai_summary}
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="mgr-resolution-notes"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.modalNotesLabel}
                </label>
                <textarea
                  id="mgr-resolution-notes"
                  rows={4}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder={t.modalNotesPlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyGuest}
                  onChange={(e) => setNotifyGuest(e.target.checked)}
                  className="w-4 h-4 accent-[#6347C2]"
                />
                <span>{t.modalNotifyLabel}</span>
              </label>

              {modalError && (
                <p className="text-xs text-red-700 dark:text-red-400 font-medium">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#ECE8F7] dark:border-[#262242]">
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="h-10 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  {TRANSLATIONS[lang].guest.cancel}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleManagerResolve()}
                  className="luxury-btn-primary h-10 px-5 text-xs font-medium text-white rounded-md disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? t.modalResolving : t.modalConfirm}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
