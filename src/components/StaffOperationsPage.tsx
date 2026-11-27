import {
  AlertTriangle,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Crown,
  Play,
  Search,
  Send,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  SENTIMENT_LABELS,
  STATUS_LABELS,
  TRANSLATIONS,
  type Language,
} from '../i18n/translations';
import {
  DEPARTMENTS,
  PRIORITIES,
  TICKET_STATUSES,
  type AuthUser,
  type Department,
  type Priority,
  type StaffMember,
  type Ticket,
  type TicketStatus,
} from '../types';
import { apiFetch } from '../utils/apiClient';
import { playUrgentChime } from '../utils/audioAlert';
import {
  formatRelativeTime,
  formatSlaCountdown,
  getPriorityTextClass,
  getSentimentTextClass,
  getStatusTextClass,
} from '../utils/formatters';
import {
  disableStaffPushNotifications,
  enableStaffPushNotifications,
  getStaffPushStatus,
  showServiceWorkerUrgentNotification,
  triggerTestStaffPush,
  type PushStatusState,
} from '../utils/pushNotifications';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface StaffOperationsPageProps {
  currentUser: AuthUser;
  audioEnabled: boolean;
  lang: Language;
  focusedTicketId?: number | null;
  refreshSignal?: number;
  onClearFocusedTicket?: () => void;
  onUrgentCountChange: (count: number) => void;
}

export function StaffOperationsPage({
  currentUser,
  audioEnabled,
  lang,
  focusedTicketId,
  refreshSignal = 0,
  onClearFocusedTicket,
  onUrgentCountChange,
}: StaffOperationsPageProps) {
  const t = TRANSLATIONS[lang].staff;
  const isAr = lang === 'ar';
  const isStaffRole = currentUser.role === 'staff';
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [urgentActiveCount, setUrgentActiveCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const [departmentFilter, setDepartmentFilter] = useState<'All' | Department>(
    () =>
      currentUser.role === 'staff' && currentUser.department
        ? currentUser.department
        : 'All'
  );
  const [priorityFilter, setPriorityFilter] = useState<'All' | Priority>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | TicketStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeStaffName, setActiveStaffName] = useState<string>(
    currentUser.role === 'staff' ? currentUser.name : 'David Chen'
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusState>({
    supported: true,
    permission: 'default',
    mode: 'inactive',
    endpoint: null,
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [highlightedTicketId, setHighlightedTicketId] = useState<number | null>(
    null
  );

  const initializedUrgentRef = useRef(false);
  const seenUrgentKeysRef = useRef<Set<string>>(new Set());
  const pushStatusRef = useRef<PushStatusState>(pushStatus);

  useEffect(() => {
    pushStatusRef.current = pushStatus;
  }, [pushStatus]);

  useEffect(() => {
    void getStaffPushStatus().then(setPushStatus);
  }, []);

  const fetchTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (departmentFilter !== 'All') {
          params.set('department', departmentFilter);
        }
        if (priorityFilter !== 'All') {
          params.set('priority', priorityFilter);
        }
        if (statusFilter !== 'All') {
          params.set('status', statusFilter);
        }
        if (searchQuery.trim()) {
          params.set('search', searchQuery.trim());
        }

        const qs = params.toString();
        const res = await apiFetch(`/api/tickets${qs ? `?${qs}` : ''}`);
        if (!res.ok) {
          throw new Error('Unable to load operations queue.');
        }

        const data = (await res.json()) as {
          tickets: Ticket[];
          urgent_active_count: number;
          staff: StaffMember[];
        };

        setTickets(data.tickets);
        setStaffList(data.staff);
        setUrgentActiveCount(data.urgent_active_count);
        onUrgentCountChange(data.urgent_active_count);
        setLastSyncedAt(new Date());
        setError(null);

        const activeUrgentTickets = data.tickets.filter(
          (tkt) =>
            tkt.priority === 'Urgent' &&
            tkt.status !== 'Resolved' &&
            tkt.status !== 'Verified'
        );

        const currentUrgentKeys = activeUrgentTickets.map(
          (tkt) => `${tkt.id}:${tkt.assigned_staff || 'unassigned'}`
        );

        if (initializedUrgentRef.current) {
          const newlyAlertable = activeUrgentTickets.filter((tkt) => {
            const key = `${tkt.id}:${tkt.assigned_staff || 'unassigned'}`;
            return !seenUrgentKeysRef.current.has(key);
          });

          if (newlyAlertable.length > 0) {
            if (audioEnabled) {
              playUrgentChime();
            }

            // Trigger Service Worker browser push alert if push is enabled
            const curPush = pushStatusRef.current;
            if (
              curPush.permission === 'granted' &&
              (curPush.mode === 'web-push' || curPush.mode === 'sw-live')
            ) {
              for (const tkt of newlyAlertable) {
                const isAssignedToMe =
                  Boolean(tkt.assigned_staff) &&
                  tkt.assigned_staff!.toLowerCase() ===
                    currentUser.name.toLowerCase();
                const isUnassignedForMyDept =
                  !tkt.assigned_staff &&
                  (!currentUser.department ||
                    tkt.department === currentUser.department);

                if (isAssignedToMe || isUnassignedForMyDept) {
                  void showServiceWorkerUrgentNotification({
                    title: isAssignedToMe
                      ? `Urgent Ticket #${tkt.id} Assigned · Room ${tkt.room_number}`
                      : `Urgent ${tkt.department} Alert · Room ${tkt.room_number}`,
                    body: `${tkt.ai_summary} — ${tkt.guest_name}`,
                    ticketId: tkt.id,
                    roomNumber: tkt.room_number,
                    department: tkt.department,
                    priority: tkt.priority,
                    assignedStaff: tkt.assigned_staff,
                    url: `/staff?ticket=${tkt.id}`,
                    tag: `lumiere-urgent-ticket-${tkt.id}`,
                    lang,
                  });
                }
              }
            }
          }
        } else {
          initializedUrgentRef.current = true;
        }
        seenUrgentKeysRef.current = new Set(currentUrgentKeys);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Unable to fetch queue.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [
      departmentFilter,
      priorityFilter,
      statusFilter,
      searchQuery,
      audioEnabled,
      currentUser.name,
      currentUser.department,
      lang,
      onUrgentCountChange,
    ]
  );

  useEffect(() => {
    void fetchTickets(false);
    const timer = setInterval(() => {
      void fetchTickets(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [fetchTickets]);

  // Refresh immediately when an incoming push or live staff socket event arrives
  useEffect(() => {
    if (refreshSignal > 0) {
      void fetchTickets(true);
    }
  }, [refreshSignal, fetchTickets]);

  // Focus and highlight the ticket opened from a browser push notification click
  useEffect(() => {
    if (!focusedTicketId) return;
    setDepartmentFilter('All');
    setPriorityFilter('All');
    setStatusFilter('All');
    setSearchQuery('');
    setHighlightedTicketId(focusedTicketId);

    const scrollTimer = setTimeout(() => {
      const el = document.getElementById(`staff-ticket-${focusedTicketId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 250);

    const clearTimer = setTimeout(() => {
      setHighlightedTicketId(null);
      onClearFocusedTicket?.();
    }, 6000);

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [focusedTicketId, onClearFocusedTicket]);

  async function handleTogglePushAlerts() {
    setPushBusy(true);
    setPushFeedback(null);
    setError(null);
    try {
      const isCurrentlyActive =
        pushStatus.mode === 'web-push' || pushStatus.mode === 'sw-live';
      const next = isCurrentlyActive
        ? await disableStaffPushNotifications()
        : await enableStaffPushNotifications();
      setPushStatus(next);
      if (next.mode === 'web-push' || next.mode === 'sw-live') {
        setPushFeedback(t.pushActiveHint);
      } else if (next.mode === 'denied') {
        setPushFeedback(t.pushBlockedHint);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update push notification settings.'
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPushAlert() {
    setPushTesting(true);
    setPushFeedback(null);
    setError(null);
    try {
      await triggerTestStaffPush(lang);
      setPushFeedback(t.pushTestSent);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to send test push alert.'
      );
    } finally {
      setPushTesting(false);
    }
  }

  useEffect(() => {
    if (isStaffRole) {
      setActiveStaffName(currentUser.name);
      return;
    }
    if (staffList.length === 0) return;
    if (departmentFilter !== 'All') {
      const match = staffList.find((s) => s.department === departmentFilter);
      if (match) setActiveStaffName(match.name);
    }
  }, [departmentFilter, staffList, isStaffRole, currentUser.name]);

  const urgentActiveTickets = useMemo(
    () =>
      tickets.filter(
        (tkt) =>
          tkt.priority === 'Urgent' &&
          tkt.status !== 'Resolved' &&
          tkt.status !== 'Verified'
      ),
    [tickets]
  );

  async function transitionTicket(
    ticket: Ticket,
    nextStatus: TicketStatus,
    assignedStaff?: string
  ) {
    setUpdatingId(ticket.id);
    try {
      const chosenStaff =
        assignedStaff ||
        ticket.assigned_staff ||
        staffList.find((s) => s.department === ticket.department)?.name ||
        activeStaffName;

      const res = await apiFetch(`/api/tickets/${ticket.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          assigned_staff: chosenStaff,
          actor: isStaffRole ? currentUser.name : chosenStaff,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(payload.error || 'Unable to update ticket status.');
      }
      await fetchTickets(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <main className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-20 md:pb-10 space-y-6 animate-luxury-enter">
      {/* Compact Luxury Concierge Operations Desk Banner */}
      <LuxuryMediaFrame
        src={HOTEL_MEDIA.conciergeLounge}
        alt={
          isAr
            ? 'مكتب الكونسيرج والعمليات الفندقية الفاخر في فندق لوميير'
            : 'Lumière private concierge salon and marble operations desk at dusk'
        }
        scrim="subtle"
        className="rounded-xl shadow-[0_18px_46px_-22px_rgba(24,16,52,0.52)]"
      >
        <div className="relative z-10 px-6 sm:px-8 py-6 text-white flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div>
            <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[#EED39A]">
              {t.kicker}
            </p>
            <h1 className="font-display text-3xl sm:text-[38px] font-semibold text-white mt-1 leading-tight drop-shadow-sm">
              {t.title}
            </h1>
            <p className="text-xs text-white/80 mt-1.5">
              {t.autoPoll}
              {lastSyncedAt && (
                <>
                  {' '}
                  · {t.lastUpdated}{' '}
                  <span className="font-mono tabular-nums text-[#F4DDA8]">
                    {lastSyncedAt.toLocaleTimeString(
                      lang === 'ar' ? 'ar-EG' : undefined,
                      {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      }
                    )}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isStaffRole ? (
              <div className="h-10 px-3.5 inline-flex items-center gap-2 text-xs text-white bg-[#130E26]/65 backdrop-blur-md border border-white/20 rounded-md">
                <span className="text-white/70">{t.operatingAs}</span>
                <span className="font-semibold">{currentUser.name}</span>
                {currentUser.department && (
                  <>
                    <span aria-hidden="true" className="text-white/40">
                      ·
                    </span>
                    <span className="text-[#F1D28C] font-medium">
                      {DEPARTMENT_LABELS[lang][currentUser.department]}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <label className="flex items-center gap-2 text-xs text-white/90">
                <span className="whitespace-nowrap font-medium">
                  {t.operatingAs}
                </span>
                <select
                  value={activeStaffName}
                  onChange={(e) => setActiveStaffName(e.target.value)}
                  className="h-10 px-3 text-xs font-medium text-[#1F1545] dark:text-[#F4F1FF] bg-white/95 dark:bg-[#151329]/95 border border-white/25 rounded-md focus-visible:outline-2 focus-visible:outline-[#DFBE7A] cursor-pointer"
                >
                  {staffList.map((member) => (
                    <option key={member.id} value={member.name}>
                      {member.name} ({DEPARTMENT_LABELS[lang][member.department]})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              disabled={pushBusy || !pushStatus.supported}
              onClick={() => void handleTogglePushAlerts()}
              className={`h-10 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border transition-all whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                pushStatus.mode === 'web-push' || pushStatus.mode === 'sw-live'
                  ? 'bg-emerald-500/20 backdrop-blur-md text-emerald-200 border-emerald-400/50 hover:bg-emerald-500/30'
                  : pushStatus.mode === 'denied'
                    ? 'bg-amber-500/20 backdrop-blur-md text-amber-200 border-amber-400/50'
                    : 'luxury-btn-gold border-transparent'
              }`}
            >
              {pushStatus.mode === 'denied' || !pushStatus.supported ? (
                <BellOff className="w-3.5 h-3.5" />
              ) : (
                <BellRing className="w-3.5 h-3.5" />
              )}
              <span>
                {pushBusy
                  ? t.pushEnabling
                  : !pushStatus.supported
                    ? t.pushUnsupported
                    : pushStatus.mode === 'denied'
                      ? t.pushBlocked
                      : pushStatus.mode === 'web-push' ||
                          pushStatus.mode === 'sw-live'
                        ? t.pushActive
                        : t.enablePush}
              </span>
            </button>

            {(pushStatus.mode === 'web-push' ||
              pushStatus.mode === 'sw-live') && (
              <button
                type="button"
                disabled={pushTesting}
                onClick={() => void handleTestPushAlert()}
                className="h-10 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-white/12 backdrop-blur-md border border-white/25 rounded-md hover:bg-white/20 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[#EAD29D]" />
                <span>{pushTesting ? t.pushTesting : t.testPush}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => playUrgentChime()}
              className="h-10 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-white/12 backdrop-blur-md border border-white/25 rounded-md hover:bg-white/20 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#EAD29D]" />
              <span>{t.testChime}</span>
            </button>
          </div>
        </div>
      </LuxuryMediaFrame>

      {pushFeedback && (
        <div className="px-4 py-2.5 text-xs text-[#271C52] dark:text-[#E8E2FA] luxury-panel rounded-xl flex items-center justify-between gap-3">
          <span>{pushFeedback}</span>
          <button
            type="button"
            onClick={() => setPushFeedback(null)}
            className="text-[11px] font-medium underline opacity-75 hover:opacity-100 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* Urgent Dispatch Alert Banner */}
      {urgentActiveCount > 0 && (
        <section
          role="alert"
          className="bg-red-50/92 dark:bg-red-950/50 backdrop-blur-md border border-red-300 dark:border-red-800 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
        >
          <div className="flex items-start sm:items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <p className="text-sm font-semibold text-red-900 dark:text-red-200">
                {t.urgentBannerTitle} —{' '}
                <span className="font-mono tabular-nums">
                  {urgentActiveCount}
                </span>{' '}
                {urgentActiveCount === 1
                  ? t.activeUrgentSingular
                  : t.activeUrgentPlural}
              </p>
              <p className="text-xs text-red-800 dark:text-red-300 mt-0.5">
                {urgentActiveTickets.length > 0
                  ? urgentActiveTickets
                      .map(
                        (item) =>
                          `${t.roomPrefix} ${item.room_number} (${DEPARTMENT_LABELS[lang][item.department]}: ${item.ai_summary})`
                      )
                      .join(' · ')
                  : t.noMatchesBody}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDepartmentFilter('All');
              setPriorityFilter('Urgent');
              setStatusFilter('All');
            }}
            className="h-9 px-4 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.focusUrgent}
          </button>
        </section>
      )}

      {/* Filter & Control Bar */}
      <section className="luxury-panel rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['All', ...DEPARTMENTS] as const).map((dept) => {
            const active = departmentFilter === dept;
            return (
              <button
                key={dept}
                type="button"
                onClick={() => setDepartmentFilter(dept)}
                className={`h-9 px-3.5 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'luxury-btn-primary text-white'
                    : 'bg-[#F4F0FA] dark:bg-[#1D1836] text-slate-700 dark:text-slate-300 hover:bg-[#EAE3F8] dark:hover:bg-[#29234B]'
                }`}
              >
                {dept === 'All' ? t.all : DEPARTMENT_LABELS[lang][dept]}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-[#ECE8F7] dark:border-[#262242]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium me-1">
              {t.priorityLabel}
            </span>
            <div className="inline-flex items-center gap-1 p-1 bg-[#F4F0FA] dark:bg-[#0E0C1D] border border-[#E4DCF4] dark:border-[#2B254B] rounded-md">
              {(['All', ...PRIORITIES] as const).map((prio) => (
                <button
                  key={prio}
                  type="button"
                  onClick={() => setPriorityFilter(prio)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    priorityFilter === prio
                      ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/30'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                  }`}
                >
                  {prio === 'All' ? t.all : PRIORITY_LABELS[lang][prio]}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 ms-0 sm:ms-2">
              <span className="font-medium">{t.statusLabel}</span>
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'All' | TicketStatus)
                }
                className="h-9 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md focus-visible:outline-2 focus-visible:outline-[#B8924A] cursor-pointer"
              >
                <option value="All">{t.allStatuses}</option>
                {TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[lang][s]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full h-9 ps-9 pe-3 text-xs text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
            />
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl"
        >
          {error}
        </div>
      )}

      {/* Actionable Ticket Cards */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-52 luxury-panel rounded-xl animate-pulse"
            />
          ))}
        </div>
      ) : tickets.length === 0 ? (
        <div className="luxury-panel rounded-xl p-12 text-center">
          <p className="text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF] mb-1">
            {t.noMatchesTitle}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {t.noMatchesBody}
          </p>
          <button
            type="button"
            onClick={() => {
              setDepartmentFilter('All');
              setPriorityFilter('All');
              setStatusFilter('All');
              setSearchQuery('');
            }}
            className="luxury-btn-primary h-9 px-4 text-xs font-medium text-white rounded-md cursor-pointer"
          >
            {t.resetFilters}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {tickets.map((ticket) => {
            const sla = formatSlaCountdown(
              ticket.sla_deadline,
              ticket.status,
              ticket.resolved_at,
              lang
            );
            const isUrgentOrEscalated =
              (ticket.priority === 'Urgent' || ticket.is_escalated) &&
              ticket.status !== 'Resolved' &&
              ticket.status !== 'Verified';

            const deptStaff = staffList.filter(
              (s) => s.department === ticket.department
            );
            const assignableStaff = deptStaff.length > 0 ? deptStaff : staffList;

            return (
              <article
                id={`staff-ticket-${ticket.id}`}
                key={ticket.id}
                className={`rounded-xl border backdrop-blur-md p-5 flex flex-col justify-between gap-4 luxury-card-interactive ${
                  highlightedTicketId === ticket.id
                    ? 'ring-2 ring-[#C8A253] dark:ring-[#E2C07D] ring-offset-2 ring-offset-[#FAF8FC] dark:ring-offset-[#090814]'
                    : ''
                } ${
                  isUrgentOrEscalated
                    ? 'bg-red-50/82 dark:bg-red-950/38 border-red-300 dark:border-red-800/80 shadow-sm'
                    : 'luxury-panel'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300">
                      <span className="font-mono font-semibold text-[#1F1545] dark:text-[#F6F2FF] tabular-nums">
                        {t.roomPrefix} {ticket.room_number}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-800 dark:text-slate-100">
                        {ticket.guest_name}
                      </span>
                      {ticket.vip_status && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#9A7431] dark:text-[#E5C175]">
                            <Crown className="w-3 h-3" />
                            <span>{t.vip}</span>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{DEPARTMENT_LABELS[lang][ticket.department]}</span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span className={getPriorityTextClass(ticket.priority)}>
                        {PRIORITY_LABELS[lang][ticket.priority]}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-slate-300 dark:text-slate-600"
                      >
                        /
                      </span>
                      <span className={getSentimentTextClass(ticket.sentiment)}>
                        {SENTIMENT_LABELS[lang][ticket.sentiment]}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h2 className="font-sans text-[15px] font-semibold text-[#1F1545] dark:text-[#F6F2FF] leading-snug">
                      {ticket.ai_summary}
                    </h2>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-[#FAF8FD] dark:bg-[#0E0C1D] border border-[#E7E0F4] dark:border-[#2A2547] rounded-md px-3 py-2">
                      “{ticket.raw_message}”
                    </p>
                  </div>

                  {ticket.is_escalated && ticket.escalation_reason && (
                    <div className="flex items-start gap-2 text-xs text-red-800 dark:text-red-300">
                      <AlertTriangle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                      <span>
                        <strong className="font-semibold">{t.escalated}</strong>{' '}
                        {ticket.escalation_reason}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 pt-1">
                    <span className={getStatusTextClass(ticket.status)}>
                      {STATUS_LABELS[lang][ticket.status]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                        sla.tone === 'overdue'
                          ? 'text-red-700 dark:text-red-400 font-semibold'
                          : sla.tone === 'warning'
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {sla.label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      #{ticket.id} · {formatRelativeTime(ticket.created_at, lang)}
                    </span>
                  </div>
                </div>

                <div className="pt-3.5 border-t border-[#ECE8F7] dark:border-[#262242] flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <span className="whitespace-nowrap">{t.assignee}</span>
                    <select
                      aria-label={`Assign staff to ticket ${ticket.id}`}
                      value={ticket.assigned_staff || ''}
                      disabled={
                        updatingId === ticket.id || ticket.status === 'Verified'
                      }
                      onChange={(e) => {
                        const chosen = e.target.value;
                        if (!chosen) return;
                        const nextStatus: TicketStatus =
                          ticket.status === 'Pending'
                            ? 'Assigned'
                            : ticket.status;
                        void transitionTicket(ticket, nextStatus, chosen);
                      }}
                      className="h-9 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md focus-visible:outline-2 focus-visible:outline-[#B8924A] cursor-pointer disabled:opacity-60"
                    >
                      <option value="">{t.unassigned}</option>
                      {assignableStaff.map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center gap-2">
                    {ticket.status === 'Pending' && (
                      <button
                        type="button"
                        disabled={updatingId === ticket.id}
                        onClick={() =>
                          void transitionTicket(
                            ticket,
                            'Assigned',
                            activeStaffName
                          )
                        }
                        className="luxury-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium text-white rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5 text-[#EAD29D]" />
                        <span>{t.assignToMe}</span>
                      </button>
                    )}

                    {ticket.status === 'Assigned' && (
                      <button
                        type="button"
                        disabled={updatingId === ticket.id}
                        onClick={() =>
                          void transitionTicket(ticket, 'In Progress')
                        }
                        className="luxury-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium text-white rounded-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-[#EAD29D]" />
                        <span>{t.startWork}</span>
                      </button>
                    )}

                    {ticket.status === 'In Progress' && (
                      <button
                        type="button"
                        disabled={updatingId === ticket.id}
                        onClick={() =>
                          void transitionTicket(ticket, 'Resolved')
                        }
                        className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t.markResolved}</span>
                      </button>
                    )}

                    {ticket.status === 'Resolved' && (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {t.awaitingGuest}
                      </span>
                    )}

                    {ticket.status === 'Verified' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {t.verifiedClosed}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
