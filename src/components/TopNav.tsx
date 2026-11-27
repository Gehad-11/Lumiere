import {
  AudioLines,
  BellRing,
  Building2,
  ClipboardList,
  ConciergeBell,
  Globe,
  LogOut,
  Moon,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  DEPARTMENT_LABELS,
  TRANSLATIONS,
  type Language,
  type ThemeMode,
} from '../i18n/translations';
import type { AuthRole, AuthUser } from '../types';

export type ActiveRoute = 'guest' | 'services' | 'assistant' | 'staff' | 'manager';

interface TopNavProps {
  user: AuthUser;
  activeRoute: ActiveRoute;
  currentRoomNumber: string;
  urgentCount: number;
  audioEnabled: boolean;
  theme: ThemeMode;
  lang: Language;
  onToggleAudio: () => void;
  onThemeChange: (next: ThemeMode) => void;
  onLangChange: (next: Language) => void;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onRefreshManager?: () => void;
  isRefreshingManager?: boolean;
}

const ROLE_LABELS: Record<Language, Record<AuthRole, string>> = {
  en: {
    admin: 'Duty Manager · Admin',
    staff: 'Department Staff',
    guest: 'Hotel Guest',
  },
  ar: {
    admin: 'مدير المناوبة · أدمن',
    staff: 'موظف عمليات',
    guest: 'نزيل الفندق',
  },
};

export function TopNav({
  user,
  activeRoute,
  currentRoomNumber,
  urgentCount,
  audioEnabled,
  theme,
  lang,
  onToggleAudio,
  onThemeChange,
  onLangChange,
  onNavigate,
  onLogout,
  onRefreshManager,
  isRefreshingManager,
}: TopNavProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const t = TRANSLATIONS[lang];
  const isAr = lang === 'ar';

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    }
    if (settingsOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [settingsOpen]);

  const allNavItems: Array<{
    key: ActiveRoute;
    label: string;
    path: string;
    icon: typeof ConciergeBell;
  }> = [
    {
      key: 'manager',
      label: t.nav.manager,
      path: '/manager',
      icon: Building2,
    },
    {
      key: 'staff',
      label: t.nav.staff,
      path: '/staff',
      icon: ClipboardList,
    },
    {
      key: 'guest',
      label: t.nav.concierge,
      path: `/guest/${user.role === 'guest' && user.room_number ? user.room_number : currentRoomNumber}`,
      icon: ConciergeBell,
    },
    {
      key: 'services',
      label: t.nav.services,
      path: '/services',
      icon: Sparkles,
    },
    {
      key: 'assistant',
      label: t.nav.assistant,
      path: '/assistant',
      icon: AudioLines,
    },
  ];

  const allowedKeysByRole: Record<AuthRole, ActiveRoute[]> = {
    admin: ['manager', 'assistant'],
    staff: ['staff', 'assistant'],
    guest: ['guest', 'services', 'assistant'],
  };

  const navItems = allNavItems.filter((item) =>
    allowedKeysByRole[user.role].includes(item.key)
  );

  const homePath =
    user.role === 'admin'
      ? '/manager'
      : user.role === 'staff'
        ? '/staff'
        : `/guest/${user.room_number || currentRoomNumber}`;

  const roleContextMeta =
    user.role === 'guest' && user.room_number
      ? `${isAr ? 'جناح' : 'Suite'} #${user.room_number}`
      : user.role === 'staff' && user.department
        ? DEPARTMENT_LABELS[lang][user.department]
        : '';

  return (
    <>
      {/* Strict 3-Zone Top Bar Contract: Brand | Role-Scoped Nav Links | 1 Settings Trigger */}
      <header className="md:sticky md:top-0 z-30 bg-white/84 dark:bg-[#100D20]/86 backdrop-blur-xl border-b border-[#E5DDF4]/90 dark:border-[#2C254B]/80 shadow-[0_6px_24px_-16px_rgba(36,27,75,0.25)] transition-colors">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Parisian palace brand wordmark */}
          <button
            type="button"
            onClick={() => onNavigate(homePath)}
            className="inline-flex items-baseline gap-2 font-display text-2xl sm:text-[28px] font-semibold tracking-tight text-[#1F1545] dark:text-[#F6F2FF] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B8924A]"
          >
            <span>{t.brand}</span>
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-[#C49B4B] dark:bg-[#E2C07D] self-center"
            />
          </button>

          {/* Zone 2: Clean single-line text navigation links scoped to user role */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8"
          >
            {navItems.map((item) => {
              const isActive = activeRoute === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className={`relative py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8924A] ${
                    isActive
                      ? 'text-[#1F1545] dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.key === 'staff' && urgentCount > 0 && (
                    <span className="ms-1.5 font-mono text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums">
                      ({urgentCount})
                    </span>
                  )}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-[#6D53C9] via-[#C8A253] to-[#6D53C9] dark:from-[#A78BFA] dark:via-[#E4C482] dark:to-[#A78BFA]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Clean Settings Action */}
          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              aria-expanded={settingsOpen}
              aria-haspopup="dialog"
              onClick={() => setSettingsOpen((prev) => !prev)}
              className="luxury-btn-primary h-10 px-4 inline-flex items-center gap-2 text-xs font-medium text-white rounded-md whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8A253]"
            >
              <Settings className="w-3.5 h-3.5 text-[#EAD29D]" />
              <span>{t.nav.settings}</span>
            </button>

            {settingsOpen && (
              <div
                role="dialog"
                aria-label={t.settings.title}
                className="absolute end-0 mt-2.5 w-80 bg-white/96 dark:bg-[#151129]/98 backdrop-blur-2xl border border-[#DFD6F2] dark:border-[#342C5B] rounded-xl shadow-2xl overflow-hidden z-50 animate-luxury-enter"
              >
                <div className="h-[2px] w-full luxury-gold-rule" />
                <div className="p-4 space-y-4">
                  {/* Signed-in Identity Header */}
                  <div className="pb-3 border-b border-[#ECE8F7] dark:border-[#292447] space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#1F1545] dark:text-[#F6F2FF] truncate">
                        {user.name}
                      </span>
                      <span className="font-mono text-[11px] text-[#9A7431] dark:text-[#DFBE7A] shrink-0">
                        {lang.toUpperCase()} · {theme === 'dark' ? 'Dark' : 'Light'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6347C2] dark:text-[#C4B5FD] font-medium truncate">
                      {ROLE_LABELS[lang][user.role]}
                      {roleContextMeta ? ` · ${roleContextMeta}` : ''}
                    </p>
                  </div>

                  {/* Theme Selector (Light / Dark) */}
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {t.settings.appearance}
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F4F0FA] dark:bg-[#0E0C1D] border border-[#E4DCF4] dark:border-[#2B254A] rounded-lg">
                      <button
                        type="button"
                        onClick={() => onThemeChange('light')}
                        className={`h-9 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          theme === 'light'
                            ? 'bg-white text-[#1F1545] shadow-xs ring-1 ring-[#C8A253]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5 text-[#B58C43]" />
                        <span>{t.settings.light}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onThemeChange('dark')}
                        className={`h-9 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          theme === 'dark'
                            ? 'bg-[#2A1F57] text-white shadow-xs ring-1 ring-[#E2C07D]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                        }`}
                      >
                        <Moon className="w-3.5 h-3.5 text-[#DFBE7A]" />
                        <span>{t.settings.dark}</span>
                      </button>
                    </div>
                  </div>

                  {/* Language Selector (English / العربية) */}
                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      <Globe className="w-3.5 h-3.5 text-[#B58C43] dark:text-[#DFBE7A]" />
                      <span>{t.settings.language}</span>
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F4F0FA] dark:bg-[#0E0C1D] border border-[#E4DCF4] dark:border-[#2B254A] rounded-lg">
                      <button
                        type="button"
                        onClick={() => onLangChange('en')}
                        className={`h-9 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          lang === 'en'
                            ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                        }`}
                      >
                        English
                      </button>
                      <button
                        type="button"
                        onClick={() => onLangChange('ar')}
                        className={`h-9 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          lang === 'ar'
                            ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                        }`}
                      >
                        العربية
                      </button>
                    </div>
                  </div>

                  {/* Role-Specific Controls */}
                  {user.role === 'staff' && (
                    <div className="pt-2 border-t border-[#ECE8F7] dark:border-[#292447] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onToggleAudio}
                        className="w-full h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#1F1545] dark:text-[#E8E3FA] bg-[#F4F0FA] dark:bg-[#211C3D] rounded-md hover:bg-[#EAE3F8] dark:hover:bg-[#2C2650] transition-colors cursor-pointer"
                      >
                        {audioEnabled ? (
                          <Volume2 className="w-3.5 h-3.5 text-[#6D53C9] dark:text-[#C4B5FD]" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                        )}
                        <span>
                          {t.settings.urgentChime}:{' '}
                          {audioEnabled ? t.settings.chimeOn : t.settings.chimeOff}
                        </span>
                      </button>
                    </div>
                  )}

                  {user.role === 'admin' &&
                    activeRoute === 'manager' &&
                    onRefreshManager && (
                      <div className="pt-2 border-t border-[#ECE8F7] dark:border-[#292447]">
                        <button
                          type="button"
                          onClick={() => {
                            onRefreshManager();
                            setSettingsOpen(false);
                          }}
                          disabled={isRefreshingManager}
                          className="w-full h-9 px-3 inline-flex items-center justify-center gap-2 text-xs font-medium text-[#1F1545] dark:text-[#E8E3FA] bg-[#F4F0FA] dark:bg-[#211C3D] rounded-md hover:bg-[#EAE3F8] dark:hover:bg-[#2C2650] transition-colors cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${isRefreshingManager ? 'animate-spin' : ''}`}
                          />
                          <span>{t.settings.refreshOverview}</span>
                        </button>
                      </div>
                    )}

                  {/* Sign Out Action */}
                  <div className="pt-2 border-t border-[#ECE8F7] dark:border-[#292447]">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        onLogout();
                      }}
                      className="w-full h-9 px-3 inline-flex items-center justify-center gap-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50/80 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 rounded-md hover:bg-red-100 dark:hover:bg-red-950/70 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{isAr ? 'تسجيل الخروج' : 'Sign Out'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Ultra-fine champagne-gold & iris hairline along the header bottom */}
        <div aria-hidden="true" className="h-[1px] w-full luxury-gold-rule opacity-60" />
      </header>

      {/* Mobile Bottom Navigation Bar */}
      {navItems.length > 1 && (
        <nav
          aria-label="Mobile navigation"
          className={`md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#100D20]/96 backdrop-blur-xl border-t border-[#E5DDF4] dark:border-[#2C254B] h-14 grid ${
            navItems.length === 2
              ? 'grid-cols-2'
              : navItems.length === 3
                ? 'grid-cols-3'
                : 'grid-cols-5'
          }`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.path)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  isActive
                    ? 'text-[#5B46A8] dark:text-[#DFBE7A]'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span className="relative inline-flex items-center">
                  <Icon className="w-4 h-4" />
                  {item.key === 'staff' && urgentCount > 0 && (
                    <BellRing className="w-3 h-3 text-red-600 dark:text-red-400 ms-0.5" />
                  )}
                </span>
                <span className="truncate max-w-[84px]">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
