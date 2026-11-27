import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import {
  HOTEL_SERVICES_CATALOG,
  SERVICE_CATEGORIES,
  type HotelServiceItem,
  type ServiceCategoryKey,
} from '../data/servicesCatalog';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  ROOM_TYPE_LABELS,
  TRANSLATIONS,
  type Language,
} from '../i18n/translations';
import type { Room, Ticket } from '../types';
import { apiFetch } from '../utils/apiClient';
import { getPriorityTextClass } from '../utils/formatters';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface HotelServicesPageProps {
  room: Room | null;
  roomNumber: string;
  lang: Language;
  onNavigateToConcierge: () => void;
}

export function HotelServicesPage({
  room,
  roomNumber,
  lang,
  onNavigateToConcierge,
}: HotelServicesPageProps) {
  const t = TRANSLATIONS[lang].services;
  const isAr = lang === 'ar';
  const [selectedCategory, setSelectedCategory] = useState<
    'All' | ServiceCategoryKey
  >('All');
  const [searchQuery, setSearchQuery] = useState('');

  // In-Room Dining Tray quantities { serviceId: count }
  const [tray, setTray] = useState<Record<string, number>>({});
  const [dispatchingTray, setDispatchingTray] = useState(false);

  // Single-service booking modal state
  const [activeService, setActiveService] = useState<HotelServiceItem | null>(
    null
  );
  const [preferredTime, setPreferredTime] = useState<string>('now');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDispatched, setLastDispatched] = useState<Ticket | null>(null);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return HOTEL_SERVICES_CATALOG.filter((item) => {
      if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.titleEn.toLowerCase().includes(q) ||
        item.titleAr.toLowerCase().includes(q) ||
        item.descEn.toLowerCase().includes(q) ||
        item.descAr.toLowerCase().includes(q) ||
        item.department.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery]);

  const trayItems = useMemo(() => {
    return Object.entries(tray)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => {
        const item = HOTEL_SERVICES_CATALOG.find((s) => s.id === id);
        return item ? { item, qty } : null;
      })
      .filter(Boolean) as Array<{ item: HotelServiceItem; qty: number }>;
  }, [tray]);

  const traySubtotal = useMemo(() => {
    return trayItems.reduce((sum, entry) => {
      const unitPrice =
        entry.item.vipComplimentary && room?.vip_status
          ? 0
          : (entry.item.priceUsd ?? 0);
      return sum + unitPrice * entry.qty;
    }, 0);
  }, [trayItems, room?.vip_status]);

  const trayFee = trayItems.length > 0 && !room?.vip_status ? 8 : 0;
  const trayTotal = traySubtotal + trayFee;

  function adjustTray(serviceId: string, delta: number) {
    setTray((prev) => {
      const nextQty = Math.max(0, (prev[serviceId] || 0) + delta);
      const copy = { ...prev };
      if (nextQty === 0) {
        delete copy[serviceId];
      } else {
        copy[serviceId] = nextQty;
      }
      return copy;
    });
  }

  async function dispatchDiningTray() {
    if (trayItems.length === 0 || dispatchingTray) return;
    setDispatchingTray(true);
    setError(null);
    try {
      const itemSummary = trayItems
        .map(
          ({ item, qty }) =>
            `${qty}x ${lang === 'ar' ? item.titleAr : item.titleEn}`
        )
        .join(', ');

      const res = await apiFetch(
        `/api/guest/${encodeURIComponent(roomNumber)}/service-request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service_title:
              lang === 'ar'
                ? `طلب خدمة الغرف (${itemSummary})`
                : `In-Room Dining Order (${itemSummary})`,
            department: 'Room Service',
            priority: 'Medium',
            preferred_time: t.timeNow,
            notes: `Estimated total: $${trayTotal}`,
            language: lang,
          }),
        }
      );

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        ticket?: Ticket;
      };
      if (!res.ok || !payload.ticket) {
        throw new Error(payload.error || 'Unable to dispatch dining order.');
      }

      setTray({});
      setLastDispatched(payload.ticket);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Order dispatch failed.'
      );
    } finally {
      setDispatchingTray(false);
    }
  }

  async function submitSingleService() {
    if (!activeService || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const timingMap: Record<string, string> = {
        now: t.timeNow,
        '30m': t.time30m,
        evening: t.timeEvening,
        tomorrow: t.timeTomorrow,
      };
      const serviceTitle =
        lang === 'ar' ? activeService.titleAr : activeService.titleEn;

      const res = await apiFetch(
        `/api/guest/${encodeURIComponent(roomNumber)}/service-request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service_title: serviceTitle,
            department: activeService.department,
            priority: activeService.defaultPriority,
            preferred_time: timingMap[preferredTime] || t.timeNow,
            notes: notes.trim(),
            language: lang,
          }),
        }
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        ticket?: Ticket;
      };
      if (!res.ok || !payload.ticket) {
        throw new Error(payload.error || 'Unable to dispatch service request.');
      }

      setLastDispatched(payload.ticket);
      setActiveService(null);
      setNotes('');
      setPreferredTime('now');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Service request failed.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  const roomLabel = room
    ? `${ROOM_TYPE_LABELS[lang][room.room_type]} #${room.room_number}`
    : `#${roomNumber}`;

  return (
    <main className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-12 space-y-6 animate-luxury-enter">
      {/* Editorial Five-Star Directory Header */}
      <section className="luxury-panel rounded-xl overflow-hidden">
        <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
        <div className="px-6 sm:px-8 py-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-[0.18em] uppercase text-[#9A7431] dark:text-[#DFBE7A]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t.kicker}</span>
            </p>
            <h1 className="font-display text-3xl sm:text-[40px] font-semibold text-[#1F1545] dark:text-[#F6F2FF] mt-1 leading-tight">
              {t.title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 max-w-3xl">
              {t.subtitle}
            </p>
          </div>
          <div className="text-xs font-mono text-[#9A7431] dark:text-[#DFBE7A] font-medium whitespace-nowrap">
            {roomLabel}
            {room?.guest_name ? ` · ${room.guest_name}` : ''}
          </div>
        </div>
      </section>

      {/* Dual Curated Palace Experience Spotlights (Dining & Thermal Spa) */}
      <section
        aria-label={isAr ? 'أبرز تجارب الفندق' : 'Signature palace experiences'}
        className="grid grid-cols-1 md:grid-cols-2 gap-5"
      >
        <button
          type="button"
          onClick={() => setSelectedCategory('Room Service')}
          className="group text-start rounded-xl overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C49B4B]"
        >
          <LuxuryMediaFrame
            src={HOTEL_MEDIA.fineDining}
            alt={
              isAr
                ? 'مائدة طعام فاخرة وخدمة غرف بمستوى ميشلان في فندق لوميير'
                : 'Lumière Michelin-inspired fine dining and in-room gourmet cloche presentation'
            }
            scrim="card"
            imgClassName="transition-transform duration-500 group-hover:scale-105"
            className="h-52 sm:h-56 rounded-xl shadow-[0_18px_42px_-20px_rgba(24,16,52,0.5)] flex items-end"
          >
            <div className="relative z-10 w-full p-5 sm:p-6 flex items-end justify-between gap-4 text-white">
              <div>
                <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[#EED39A]">
                  {isAr ? 'مطبخ لوميير الفاخر · 24 ساعة' : '24-Hour Gastronomy'}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white mt-0.5">
                  {isAr ? 'تجربة الطعام داخل الجناح' : 'Private In-Room Dining'}
                </h2>
                <p className="text-xs text-white/80 mt-1 max-w-sm">
                  {isAr
                    ? 'أطباق فرنسية راقية ومخبوزات صباحية تُقدّم مباشرة إلى جناحك.'
                    : 'Chef-curated Michelin cuisine and artisan viennoiserie served tableside.'}
                </p>
              </div>
              <span className="h-9 w-9 rounded-full bg-white/15 backdrop-blur-md border border-white/25 inline-flex items-center justify-center shrink-0 group-hover:bg-[#D4B06A] group-hover:text-[#161029] transition-colors">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </LuxuryMediaFrame>
        </button>

        <button
          type="button"
          onClick={() => setSelectedCategory('Spa & Wellness')}
          className="group text-start rounded-xl overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C49B4B]"
        >
          <LuxuryMediaFrame
            src={HOTEL_MEDIA.spaSanctuary}
            alt={
              isAr
                ? 'سبا لوميير الحراري الفاخر بمسبح حجري دافئ وإضاءة شموع ذهبية'
                : 'Lumière subterranean thermal spa sanctuary with candlelit indoor limestone pool'
            }
            scrim="card"
            imgClassName="transition-transform duration-500 group-hover:scale-105"
            className="h-52 sm:h-56 rounded-xl shadow-[0_18px_42px_-20px_rgba(24,16,52,0.5)] flex items-end"
          >
            <div className="relative z-10 w-full p-5 sm:p-6 flex items-end justify-between gap-4 text-white">
              <div>
                <p className="text-[11px] font-medium tracking-[0.2em] uppercase text-[#EED39A]">
                  {isAr ? 'ملاذ العافية والسبا الحراري' : 'Thermal Wellness Sanctuary'}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white mt-0.5">
                  {isAr ? 'السبا والعلاج باللافندر' : 'Spa & Botanical Rituals'}
                </h2>
                <p className="text-xs text-white/80 mt-1 max-w-sm">
                  {isAr
                    ? 'جلسات تدليك عطرية، مسبح حراري هادئ، وحجوزات كابانا خاصة.'
                    : 'Bespoke lavender aromatherapy, heated limestone pools, and private cabanas.'}
                </p>
              </div>
              <span className="h-9 w-9 rounded-full bg-white/15 backdrop-blur-md border border-white/25 inline-flex items-center justify-center shrink-0 group-hover:bg-[#D4B06A] group-hover:text-[#161029] transition-colors">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </LuxuryMediaFrame>
        </button>
      </section>

      {/* Instant Dispatch Confirmation Banner */}
      {lastDispatched && (
        <section
          role="status"
          className="bg-emerald-50/92 dark:bg-emerald-950/55 backdrop-blur-md border border-emerald-300 dark:border-emerald-800 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-sm text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>
              {t.successPrefix}{' '}
              <strong className="font-mono tabular-nums">
                #{lastDispatched.id}
              </strong>{' '}
              ({DEPARTMENT_LABELS[lang][lastDispatched.department]})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onNavigateToConcierge}
              className="h-9 px-3.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.viewInTracker}
            </button>
            <button
              type="button"
              aria-label="Dismiss confirmation"
              onClick={() => setLastDispatched(null)}
              className="p-1.5 text-emerald-800 dark:text-emerald-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs text-red-800 dark:text-red-300 bg-red-50/90 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl"
        >
          {error}
        </div>
      )}

      {/* Filter & Search Bar */}
      <section className="luxury-panel rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('All')}
            className={`h-9 px-3.5 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
              selectedCategory === 'All'
                ? 'luxury-btn-primary text-white'
                : 'bg-[#F4F0FA] dark:bg-[#1D1836] text-slate-700 dark:text-slate-300 hover:bg-[#EAE3F8] dark:hover:bg-[#29234B]'
            }`}
          >
            {t.allCategories}
          </button>
          {SERVICE_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setSelectedCategory(cat.key)}
                className={`h-9 px-3.5 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'luxury-btn-primary text-white'
                    : 'bg-[#F4F0FA] dark:bg-[#1D1836] text-slate-700 dark:text-slate-300 hover:bg-[#EAE3F8] dark:hover:bg-[#29234B]'
                }`}
              >
                {lang === 'ar' ? cat.labelAr : cat.labelEn}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full h-9 ps-9 pe-3 text-xs text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
          />
        </div>
      </section>

      {/* Main Content Grid: Services Catalog + Persistent In-Room Dining Tray */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Services Grid */}
        <div className="lg:col-span-8">
          {filteredServices.length === 0 ? (
            <div className="luxury-panel rounded-xl p-12 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-4">
                {t.emptySearch}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('All');
                  setSearchQuery('');
                }}
                className="luxury-btn-primary h-9 px-4 text-xs font-medium text-white rounded-md cursor-pointer"
              >
                {t.resetFilters}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredServices.map((service) => {
                const qty = tray[service.id] || 0;
                const isVipFree = Boolean(
                  service.vipComplimentary && room?.vip_status
                );
                const priceLabel =
                  service.priceUsd === null
                    ? t.complimentary
                    : isVipFree
                      ? t.includedVip
                      : `$${service.priceUsd}`;

                return (
                  <article
                    key={service.id}
                    className="luxury-panel luxury-card-interactive rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      {/* Unboxed Metadata Line */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[#6347C2] dark:text-[#C4B5FD]">
                            {DEPARTMENT_LABELS[lang][service.department]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {lang === 'ar' ? service.hoursAr : service.hoursEn}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-[#9A7431] dark:text-[#DFBE7A] tabular-nums">
                          {priceLabel}
                        </span>
                      </div>

                      <h2 className="font-sans text-[15px] font-semibold text-[#1F1545] dark:text-[#F6F2FF] leading-snug">
                        {lang === 'ar' ? service.titleAr : service.titleEn}
                      </h2>

                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {lang === 'ar' ? service.descAr : service.descEn}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#ECE8F7] dark:border-[#262242] flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3 text-[#B58C43] dark:text-[#DFBE7A]" />
                          {service.slaMinutes}m
                        </span>
                        {service.defaultPriority === 'Urgent' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={getPriorityTextClass(
                                service.defaultPriority
                              )}
                            >
                              {PRIORITY_LABELS[lang][service.defaultPriority]}
                            </span>
                          </>
                        )}
                      </div>

                      {service.isDiningItem ? (
                        qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => adjustTray(service.id, 1)}
                            className="luxury-btn-primary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-white rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#EAD29D]" />
                            <span>{t.addToTray}</span>
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-2 bg-[#F4F0FA] dark:bg-[#221D40] border border-[#DDD5F0] dark:border-[#393262] rounded-md p-1">
                            <button
                              type="button"
                              aria-label="Decrease quantity"
                              onClick={() => adjustTray(service.id, -1)}
                              className="w-7 h-7 inline-flex items-center justify-center rounded bg-white dark:bg-[#141128] text-[#1F1545] dark:text-white cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-mono text-xs font-semibold px-1.5 tabular-nums text-[#1F1545] dark:text-white">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase quantity"
                              onClick={() => adjustTray(service.id, 1)}
                              className="w-7 h-7 inline-flex items-center justify-center rounded bg-[#271C52] dark:bg-[#6D53C9] text-white cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveService(service);
                            setPreferredTime('now');
                            setNotes('');
                          }}
                          className={`h-9 px-3.5 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
                            service.defaultPriority === 'Urgent'
                              ? 'bg-red-700 hover:bg-red-800 text-white'
                              : 'luxury-btn-primary text-white'
                          }`}
                        >
                          {service.priceUsd !== null
                            ? t.bookService
                            : t.requestService}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sticky Panel: In-Room Dining Order Tray */}
        <aside className="lg:col-span-4 lg:sticky lg:top-22 luxury-panel rounded-xl overflow-hidden">
          <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#ECE8F7] dark:border-[#262242] pb-3.5">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#B58C43] dark:text-[#DFBE7A]" />
                <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                  {t.orderTrayTitle}
                </h2>
              </div>
              {trayItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTray({})}
                  className="text-xs text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                >
                  {t.clearTray}
                </button>
              )}
            </div>

            {trayItems.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center leading-relaxed">
                {t.trayEmpty}
              </p>
            ) : (
              <div className="space-y-3">
                <div className="divide-y divide-[#ECE8F7] dark:divide-[#262242]">
                  {trayItems.map(({ item, qty }) => {
                    const unitPrice =
                      item.vipComplimentary && room?.vip_status
                        ? 0
                        : (item.priceUsd ?? 0);
                    return (
                      <div
                        key={item.id}
                        className="py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-[#1F1545] dark:text-[#F6F2FF] truncate">
                            {lang === 'ar' ? item.titleAr : item.titleEn}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {qty} × ${unitPrice}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-semibold text-[#9A7431] dark:text-[#DFBE7A] tabular-nums">
                            ${unitPrice * qty}
                          </span>
                          <button
                            type="button"
                            aria-label="Remove item"
                            onClick={() => adjustTray(item.id, -qty)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-[#ECE8F7] dark:border-[#262242] space-y-1.5 text-xs">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {room?.vip_status ? t.trayVipNote : t.trayStandardNote}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {t.totalLabel}
                    </span>
                    <span className="font-mono text-xl font-semibold text-[#1F1545] dark:text-[#DFBE7A] tabular-nums">
                      ${trayTotal}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={dispatchingTray}
                  onClick={() => void dispatchDiningTray()}
                  className="luxury-btn-gold w-full h-11 text-xs font-semibold disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {dispatchingTray ? t.dispatching : t.dispatchOrder}
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Single Service Booking Modal */}
      {activeService && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#0B0818]/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#151129] border border-[#DFD6F2] dark:border-[#342C5B] rounded-xl max-w-md w-full overflow-hidden shadow-2xl animate-luxury-enter">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#9A7431] dark:text-[#DFBE7A]">
                    {DEPARTMENT_LABELS[lang][activeService.department]} ·{' '}
                    {roomLabel}
                  </p>
                  <h3 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF] mt-0.5">
                    {lang === 'ar'
                      ? activeService.titleAr
                      : activeService.titleEn}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setActiveService(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {lang === 'ar' ? activeService.descAr : activeService.descEn}
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="service-time-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.preferredTimeLabel}
                </label>
                <select
                  id="service-time-select"
                  value={preferredTime}
                  onChange={(e) => setPreferredTime(e.target.value)}
                  className="w-full h-10 px-3 text-xs text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                >
                  <option value="now">{t.timeNow}</option>
                  <option value="30m">{t.time30m}</option>
                  <option value="evening">{t.timeEvening}</option>
                  <option value="tomorrow">{t.timeTomorrow}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="service-notes"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.notesLabel}
                </label>
                <textarea
                  id="service-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t.notesPlaceholder}
                  className="w-full px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A]"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#ECE8F7] dark:border-[#262242]">
                <button
                  type="button"
                  onClick={() => setActiveService(null)}
                  className="h-10 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  {TRANSLATIONS[lang].guest.cancel}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitSingleService()}
                  className="luxury-btn-primary h-10 px-5 text-xs font-medium text-white disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {submitting ? t.dispatching : t.confirmDispatch}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
