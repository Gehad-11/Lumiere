import { signInWithPopup } from 'firebase/auth';
import {
  Building2,
  ClipboardList,
  ConciergeBell,
  Globe,
  KeyRound,
  Lock,
  Moon,
  Sparkles,
  Sun,
  UserPlus,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { HOTEL_MEDIA } from '../assets/hotelMedia';
import {
  DEPARTMENT_LABELS,
  ROOM_TYPE_LABELS,
  TRANSLATIONS,
  type Language,
  type ThemeMode,
} from '../i18n/translations';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  DEPARTMENTS,
  type AuthRole,
  type AuthStatusResponse,
  type AuthUser,
  type Department,
} from '../types';
import { LuxuryMediaFrame } from './LuxuryMediaFrame';

interface LoginPortalProps {
  theme: ThemeMode;
  lang: Language;
  onThemeChange: (next: ThemeMode) => void;
  onLangChange: (next: Language) => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

type RoomTypeOption = 'Standard' | 'Deluxe' | 'Suite' | 'Penthouse';
const ROOM_TYPE_OPTIONS: RoomTypeOption[] = [
  'Standard',
  'Deluxe',
  'Suite',
  'Penthouse',
];

export function LoginPortal({
  theme,
  lang,
  onThemeChange,
  onLangChange,
  onAuthenticated,
}: LoginPortalProps) {
  const isAr = lang === 'ar';
  const t = TRANSLATIONS[lang];

  const [activeTab, setActiveTab] = useState<AuthRole>('guest');
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  // Guest mode & forms
  const [guestMode, setGuestMode] = useState<'signin' | 'register'>('signin');
  const [guestSignInMethod, setGuestSignInMethod] = useState<'suite' | 'email'>(
    'suite'
  );
  const [roomNumber, setRoomNumber] = useState('504');
  const [guestLastName, setGuestLastName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [guestPassword, setGuestPassword] = useState('');
  const [guestConfirmPassword, setGuestConfirmPassword] = useState('');
  const [guestFullName, setGuestFullName] = useState('');
  const [guestRoomType, setGuestRoomType] = useState<RoomTypeOption>('Suite');

  // Staff mode & forms
  const [staffMode, setStaffMode] = useState<'signin' | 'register'>('signin');
  const [staffSignInMethod, setStaffSignInMethod] = useState<
    'roster' | 'email'
  >('roster');
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffFullName, setStaffFullName] = useState('');
  const [staffDepartment, setStaffDepartment] =
    useState<Department>('Concierge');
  const [staffJobRole, setStaffJobRole] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffConfirmPassword, setStaffConfirmPassword] = useState('');

  // Admin form state (STRICTLY Sign-In Only — no registration)
  const [adminPassword, setAdminPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as AuthStatusResponse;
        setStatus(data);
        if (data.staff_roster.length > 0) {
          setSelectedStaffId((prev) => prev || String(data.staff_roster[0].id));
        }
        if (data.room_directory.length > 0) {
          setRoomNumber((prev) =>
            data.room_directory.some((r) => r.room_number === prev)
              ? prev
              : data.room_directory[0].room_number
          );
        }
      }
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const selectedStaff = status?.staff_roster.find(
    (s) => String(s.id) === selectedStaffId
  );
  const staffNeedsClaim =
    staffMode === 'signin' &&
    staffSignInMethod === 'roster' &&
    selectedStaff
      ? !selectedStaff.is_claimed
      : false;
  const adminNeedsSetup = status ? !status.admin_configured : false;

  async function handleGoogleAuth(role: 'guest' | 'staff') {
    setError(null);
    setGoogleLoading(true);
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await credential.user.getIdToken();

      const res = await fetch('/api/auth/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_token: idToken,
          role,
          department: role === 'staff' ? staffDepartment : undefined,
          room_type: role === 'guest' ? guestRoomType : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        user?: AuthUser;
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(
          data.error ||
            (isAr
              ? 'تعذر إكمال تسجيل الدخول بحساب Google.'
              : 'Unable to complete Google sign-in.')
        );
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('popup-closed-by-user')) {
        setError(
          isAr
            ? 'تم إغلاق نافذة تسجيل الدخول بـ Google.'
            : 'Google sign-in popup was closed.'
        );
      } else {
        setError(
          message ||
            (isAr
              ? 'حدث خطأ أثناء تسجيل الدخول بـ Google.'
              : 'Google sign-in failed.')
        );
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleGuestSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (guestMode === 'register') {
      if (guestPassword.length < 8) {
        setError(
          isAr
            ? 'يجب أن تكون كلمة المرور 8 أحرف على الأقل.'
            : 'Password must be at least 8 characters.'
        );
        return;
      }
      if (guestPassword !== guestConfirmPassword) {
        setError(
          isAr ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      let res: Response;
      if (guestMode === 'register') {
        res = await fetch('/api/auth/register/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: guestFullName.trim(),
            email: guestEmail.trim(),
            password: guestPassword,
            room_type: guestRoomType,
          }),
        });
      } else if (guestSignInMethod === 'email') {
        res = await fetch('/api/auth/login/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: guestEmail.trim(),
            password: guestPassword,
          }),
        });
      } else {
        res = await fetch('/api/auth/login/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            room_number: roomNumber.trim(),
            last_name: guestLastName.trim(),
          }),
        });
      }

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        user?: AuthUser;
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(
          data.error ||
            (isAr
              ? 'بيانات الدخول غير صحيحة.'
              : 'Unable to authenticate guest account.')
        );
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStaffSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (staffMode === 'register' || staffNeedsClaim) {
      if (staffPassword.length < 8) {
        setError(
          isAr
            ? 'يجب أن تكون كلمة المرور 8 أحرف على الأقل.'
            : 'Password must be at least 8 characters.'
        );
        return;
      }
      if (staffPassword !== staffConfirmPassword) {
        setError(
          isAr ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      let res: Response;
      if (staffMode === 'register') {
        res = await fetch('/api/auth/register/staff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: staffFullName.trim(),
            email: staffEmail.trim(),
            department: staffDepartment,
            role: staffJobRole.trim() || 'Department Specialist',
            password: staffPassword,
          }),
        });
      } else if (staffSignInMethod === 'email') {
        res = await fetch('/api/auth/login/staff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: staffEmail.trim(),
            password: staffPassword,
          }),
        });
      } else {
        const endpoint = staffNeedsClaim
          ? '/api/auth/staff/claim'
          : '/api/auth/login/staff';
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            staff_id: Number(selectedStaffId),
            password: staffPassword,
          }),
        });
      }

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        user?: AuthUser;
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || 'Staff authentication failed.');
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdminSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (adminNeedsSetup && adminPassword.length < 8) {
      setError(
        isAr
          ? 'يجب أن تكون كلمة مرور الأدمن 8 أحرف على الأقل.'
          : 'Admin passcode must be at least 8 characters.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = adminNeedsSetup
        ? '/api/auth/setup-admin'
        : '/api/auth/login/admin';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        user?: AuthUser;
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(
          data.error ||
            (isAr ? 'كلمة مرور الأدمن غير صحيحة.' : 'Invalid Admin passcode.')
        );
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  const roleTabs: Array<{
    role: AuthRole;
    label: string;
    icon: typeof ConciergeBell;
  }> = [
    {
      role: 'guest',
      label: isAr ? 'نزيل الفندق' : 'Guest',
      icon: ConciergeBell,
    },
    {
      role: 'staff',
      label: isAr ? 'موظف القسم' : 'Staff',
      icon: ClipboardList,
    },
    {
      role: 'admin',
      label: isAr ? 'الأدمن / المدير' : 'Admin / Manager',
      icon: Building2,
    },
  ];

  const inputClass =
    'w-full h-11 px-3.5 text-sm text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A] transition-colors';
  const compactInputClass =
    'w-full h-10 px-3 text-sm text-slate-900 dark:text-slate-100 bg-[#F9F7FD] dark:bg-[#0E0C1D] border border-[#DDD5F0] dark:border-[#2F2952] rounded-md placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#B8924A] transition-colors';

  return (
    <div className="min-h-screen flex flex-col">
      {/* Refined Palace Header */}
      <header className="w-full bg-white/80 dark:bg-[#100D20]/84 backdrop-blur-xl border-b border-[#E5DDF4] dark:border-[#2C254B]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <div className="inline-flex items-baseline gap-2.5">
            <span className="font-display text-2xl sm:text-[29px] font-semibold tracking-tight text-[#1F1545] dark:text-[#F6F2FF] whitespace-nowrap">
              {t.brand}
            </span>
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-[#C49B4B] dark:bg-[#E2C07D] self-center"
            />
            <span className="hidden sm:inline text-[11px] tracking-[0.2em] uppercase text-[#9A7431] dark:text-[#DFBE7A] font-medium">
              {isAr ? 'قصر لوميير · باريس' : 'Grand Palace · Paris'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onLangChange(lang === 'ar' ? 'en' : 'ar')}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#1F1545] dark:text-[#ECE6FF] bg-white/90 dark:bg-[#1A1633] border border-[#DFD6F2] dark:border-[#322B59] rounded-md hover:border-[#B8924A] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-[#B58C43] dark:text-[#DFBE7A]" />
              <span>{lang === 'ar' ? 'English' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}
              aria-label={
                theme === 'dark'
                  ? 'Switch to light mode'
                  : 'Switch to dark mode'
              }
              className="h-9 w-9 inline-flex items-center justify-center text-[#1F1545] dark:text-[#ECE6FF] bg-white/90 dark:bg-[#1A1633] border border-[#DFD6F2] dark:border-[#322B59] rounded-md hover:border-[#B8924A] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#DFBE7A]" />
              ) : (
                <Moon className="w-4 h-4 text-[#6347C2]" />
              )}
            </button>
          </div>
        </div>
        <div aria-hidden="true" className="h-[1px] w-full luxury-gold-rule opacity-60" />
      </header>

      {/* Grand Palace Split Access Showcase */}
      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[1080px] grid grid-cols-1 lg:grid-cols-12 gap-7 items-stretch animate-luxury-enter">
          {/* Left: Living 5-Star Architectural Lobby Showcase */}
          <LuxuryMediaFrame
            src={HOTEL_MEDIA.grandLobby}
            alt={
              isAr
                ? 'بهو فندق لوميير الفاخر بثريات الكريستال والرخام الباريسي عند الغسق'
                : 'Lumière Grand Palace Hotel marble lobby with crystal chandeliers at twilight'
            }
            kenBurns
            scrim="hero"
            className="lg:col-span-5 rounded-xl min-h-[380px] lg:min-h-[600px] shadow-[0_24px_60px_-24px_rgba(24,16,52,0.55)] flex flex-col justify-between"
          >
            <div className="relative z-10 flex-1 flex flex-col justify-between p-7 sm:p-8 text-white">
              {/* Top Palace Emblem */}
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 text-[11px] font-medium tracking-[0.22em] uppercase text-[#EED39A]">
                  <Sparkles className="w-3.5 h-3.5 text-[#E5C175]" />
                  <span>{t.brandFull}</span>
                </div>
                <div className="h-[1px] w-16 bg-gradient-to-r from-[#E5C175] to-transparent" />
                <h1 className="font-display text-3xl sm:text-[40px] font-semibold text-white leading-[1.12] drop-shadow-sm">
                  {isAr
                    ? 'ضيافة ملكية تفوق التوقعات'
                    : 'Timeless Palace Hospitality'}
                </h1>
                <p className="text-sm text-white/85 leading-relaxed max-w-md">
                  {isAr
                    ? 'بوابة فندق لوميير المتكاملة: تجربة كونسيرج فاخرة للنزلاء، تنسيق لحظي لفرق الأقسام، وغرفة قيادة تنفيذية لمدير المناوبة.'
                    : 'Seamless private concierge for suite guests, real-time dispatch for department teams, and executive oversight for Duty Management.'}
                </p>
              </div>

              {/* Bottom 3-Portal Editorial Legend */}
              <div className="space-y-3.5 pt-6 mt-6 border-t border-white/15">
                <div className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-[#E8C882] pt-0.5 shrink-0">
                    01
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {isAr
                        ? 'بوابة النزيل (دخول وتسجيل)'
                        : 'Guest Suite Sanctuary'}
                    </p>
                    <p className="text-[11px] text-white/75 mt-0.5 leading-relaxed">
                      {isAr
                        ? 'كونسيرج ذكي، مكالمة صوتية فورية، وقائمة كاملة لخدمات القصر.'
                        : 'Private AI Concierge, live voice salon, and full 5-star services.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-[#E8C882] pt-0.5 shrink-0">
                    02
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {isAr
                        ? 'موظفو الأقسام (دخول وتسجيل)'
                        : 'Department Operations Desk'}
                    </p>
                    <p className="text-[11px] text-white/75 mt-0.5 leading-relaxed">
                      {isAr
                        ? 'طابور تذاكر لحظي، إشعارات متصفح عاجلة، وتنبيهات صوتية.'
                        : 'Live ticket dispatch queue with background push alerts & chimes.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-[#E8C882] pt-0.5 shrink-0">
                    03
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {isAr
                        ? 'الأدمن / مدير المناوبة (دخول فقط)'
                        : 'Duty Manager Command'}
                    </p>
                    <p className="text-[11px] text-white/75 mt-0.5 leading-relaxed">
                      {isAr
                        ? 'مؤشرات الأداء التنفيذية، التصعيدات الفورية، وحوكمة الطاقم.'
                        : 'Passcode-protected KPIs, escalations, analytics, and staff control.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </LuxuryMediaFrame>

          {/* Right: Luminous Marble/Obsidian Authentication Studio */}
          <section className="lg:col-span-7 luxury-panel rounded-xl overflow-hidden flex flex-col justify-between">
            <div aria-hidden="true" className="h-[2px] w-full luxury-gold-rule" />

            <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between">
              <div>
                {/* 3-Role Segmented Switcher */}
                <div
                  role="tablist"
                  aria-label="Account role"
                  className="grid grid-cols-3 gap-1.5 p-1 bg-[#F4F0FA] dark:bg-[#0D0B1B] border border-[#E4DCF4] dark:border-[#2B254B] rounded-lg mb-6"
                >
                  {roleTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.role;
                    return (
                      <button
                        key={tab.role}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        onClick={() => {
                          setActiveTab(tab.role);
                          setError(null);
                        }}
                        className={`h-10 px-2 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap cursor-pointer ${
                          active
                            ? 'luxury-btn-primary text-white'
                            : 'text-slate-600 dark:text-slate-400 hover:text-[#1F1545] dark:hover:text-white'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-[#EAD29D]' : ''
                          }`}
                        />
                        <span className="truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {loadingStatus ? (
                  <div className="space-y-4 py-8">
                    <div className="h-10 bg-slate-200/70 dark:bg-[#23203E] rounded animate-pulse" />
                    <div className="h-10 bg-slate-200/70 dark:bg-[#23203E] rounded animate-pulse" />
                    <div className="h-11 bg-slate-200/70 dark:bg-[#23203E] rounded animate-pulse" />
                  </div>
                ) : (
                  <>
                    {/* TAB 1: GUEST */}
                    {activeTab === 'guest' && (
                      <form onSubmit={handleGuestSubmit} className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                              {guestMode === 'register'
                                ? isAr
                                  ? 'تسجيل حساب نزيل جديد'
                                  : 'Register Guest Account'
                                : isAr
                                  ? 'دخول نزلاء فندق لوميير'
                                  : 'Guest Suite Sign-In'}
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {guestMode === 'register'
                                ? isAr
                                  ? 'أنشئ حسابك كضيف لتخصيص جناحك والوصول للكونسيرج الذكي فوراً.'
                                  : 'Create your guest account to check into a dedicated suite and access your concierge.'
                                : isAr
                                  ? 'سجّل الدخول برقم الغرفة واسم العائلة أو بالبريد الإلكتروني المسجل.'
                                  : 'Sign in using your checked-in suite number or your registered guest email.'}
                            </p>
                          </div>

                          <div className="inline-flex p-0.5 bg-[#F4F0FA] dark:bg-[#0D0B1B] border border-[#E4DCF4] dark:border-[#2B254B] rounded-md text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setGuestMode('signin');
                                setError(null);
                              }}
                              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition-colors ${
                                guestMode === 'signin'
                                  ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/30'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {isAr ? 'دخول' : 'Sign In'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setGuestMode('register');
                                setError(null);
                              }}
                              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition-colors ${
                                guestMode === 'register'
                                  ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/30'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {isAr ? 'حساب جديد' : 'Register'}
                            </button>
                          </div>
                        </div>

                        {guestMode === 'signin' ? (
                          <>
                            <div className="flex items-center gap-5 border-b border-[#ECE8F7] dark:border-[#262242] pb-2 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setGuestSignInMethod('suite');
                                  setError(null);
                                }}
                                className={`font-medium pb-1 cursor-pointer border-b-2 transition-colors ${
                                  guestSignInMethod === 'suite'
                                    ? 'border-[#C49B4B] text-[#1F1545] dark:text-white'
                                    : 'border-transparent text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isAr ? 'برقم الجناح' : 'Suite Check-In'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setGuestSignInMethod('email');
                                  setError(null);
                                }}
                                className={`font-medium pb-1 cursor-pointer border-b-2 transition-colors ${
                                  guestSignInMethod === 'email'
                                    ? 'border-[#C49B4B] text-[#1F1545] dark:text-white'
                                    : 'border-transparent text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isAr ? 'بالبريد وكلمة المرور' : 'Email & Password'}
                              </button>
                            </div>

                            {guestSignInMethod === 'suite' ? (
                              <>
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor="guest-room-select"
                                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    {isAr
                                      ? 'رقم الجناح / الغرفة'
                                      : 'Suite / Room Number'}
                                  </label>
                                  <select
                                    id="guest-room-select"
                                    value={roomNumber}
                                    onChange={(e) => setRoomNumber(e.target.value)}
                                    className={`${inputClass} cursor-pointer`}
                                  >
                                    {(status?.room_directory || []).map((r) => (
                                      <option
                                        key={r.room_number}
                                        value={r.room_number}
                                      >
                                        {ROOM_TYPE_LABELS[lang][r.room_type]} #
                                        {r.room_number} ({t.guest.floor} {r.floor})
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="space-y-1.5">
                                  <label
                                    htmlFor="guest-last-name"
                                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    {isAr
                                      ? 'اسم العائلة المسجل'
                                      : 'Registered Guest Last Name'}
                                  </label>
                                  <input
                                    id="guest-last-name"
                                    type="text"
                                    required
                                    autoComplete="family-name"
                                    value={guestLastName}
                                    onChange={(e) =>
                                      setGuestLastName(e.target.value)
                                    }
                                    placeholder={
                                      isAr
                                        ? 'مثال: Rostova لجناح 504'
                                        : 'e.g., Rostova (for Suite 504)'
                                    }
                                    className={inputClass}
                                  />
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {isAr
                                      ? 'أمثلة للتجربة: جناح 504 (Rostova) · بنتهاوس 510 (Sterling) · غرفة 204 (Al-Mansoor)'
                                      : 'Sample checked-in suites: 504 (Rostova) · 510 (Sterling) · 204 (Al-Mansoor)'}
                                  </p>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor="guest-login-email"
                                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    {isAr ? 'البريد الإلكتروني' : 'Email Address'}
                                  </label>
                                  <input
                                    id="guest-login-email"
                                    type="email"
                                    required
                                    autoComplete="email"
                                    value={guestEmail}
                                    onChange={(e) => setGuestEmail(e.target.value)}
                                    placeholder="guest@example.com"
                                    className={inputClass}
                                  />
                                </div>
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor="guest-login-password"
                                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    {isAr ? 'كلمة المرور' : 'Password'}
                                  </label>
                                  <input
                                    id="guest-login-password"
                                    type="password"
                                    required
                                    autoComplete="current-password"
                                    value={guestPassword}
                                    onChange={(e) =>
                                      setGuestPassword(e.target.value)
                                    }
                                    className={inputClass}
                                  />
                                </div>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="guest-reg-name"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'الاسم الكامل' : 'Full Name'}
                                </label>
                                <input
                                  id="guest-reg-name"
                                  type="text"
                                  required
                                  autoComplete="name"
                                  value={guestFullName}
                                  onChange={(e) =>
                                    setGuestFullName(e.target.value)
                                  }
                                  placeholder={
                                    isAr ? 'مثال: سارة المنصور' : 'e.g., Clara Beaumont'
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="guest-reg-type"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'فئة الجناح' : 'Preferred Suite Tier'}
                                </label>
                                <select
                                  id="guest-reg-type"
                                  value={guestRoomType}
                                  onChange={(e) =>
                                    setGuestRoomType(
                                      e.target.value as RoomTypeOption
                                    )
                                  }
                                  className={`${compactInputClass} cursor-pointer`}
                                >
                                  {ROOM_TYPE_OPTIONS.map((rt) => (
                                    <option key={rt} value={rt}>
                                      {ROOM_TYPE_LABELS[lang][rt]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <label
                                htmlFor="guest-reg-email"
                                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                              >
                                {isAr ? 'البريد الإلكتروني' : 'Email Address'}
                              </label>
                              <input
                                id="guest-reg-email"
                                type="email"
                                required
                                autoComplete="email"
                                value={guestEmail}
                                onChange={(e) => setGuestEmail(e.target.value)}
                                placeholder="guest@example.com"
                                className={compactInputClass}
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="guest-reg-password"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr
                                    ? 'كلمة المرور (8+ أحرف)'
                                    : 'Password (8+ chars)'}
                                </label>
                                <input
                                  id="guest-reg-password"
                                  type="password"
                                  required
                                  minLength={8}
                                  autoComplete="new-password"
                                  value={guestPassword}
                                  onChange={(e) =>
                                    setGuestPassword(e.target.value)
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="guest-reg-confirm"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}
                                </label>
                                <input
                                  id="guest-reg-confirm"
                                  type="password"
                                  required
                                  minLength={8}
                                  autoComplete="new-password"
                                  value={guestConfirmPassword}
                                  onChange={(e) =>
                                    setGuestConfirmPassword(e.target.value)
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {error && (
                          <p
                            role="alert"
                            className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-3 py-2"
                          >
                            {error}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={submitting || googleLoading}
                          className="luxury-btn-primary w-full h-11 inline-flex items-center justify-center gap-2 text-sm font-medium text-white disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          {guestMode === 'register' ? (
                            <UserPlus className="w-4 h-4 text-[#EAD29D]" />
                          ) : (
                            <ConciergeBell className="w-4 h-4 text-[#EAD29D]" />
                          )}
                          <span>
                            {submitting
                              ? isAr
                                ? 'جارٍ المعالجة...'
                                : 'Processing...'
                              : guestMode === 'register'
                                ? isAr
                                  ? 'إنشاء حساب النزيل والدخول'
                                  : 'Register & Enter Suite'
                                : isAr
                                  ? 'دخول إلى جناحي'
                                  : 'Enter Suite Concierge'}
                          </span>
                        </button>

                        <div className="relative py-1">
                          <div className="absolute inset-0 flex items-center">
                            <div className="w-full border-t border-[#E4DFF2] dark:border-[#2A2647]" />
                          </div>
                          <div className="relative flex justify-center text-[11px]">
                            <span className="px-2.5 bg-white dark:bg-[#131026] text-slate-500 dark:text-slate-400">
                              {isAr ? 'أو' : 'or'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={googleLoading || submitting}
                          onClick={() => void handleGoogleAuth('guest')}
                          className="w-full h-10 inline-flex items-center justify-center gap-2 text-xs font-medium text-[#1F1545] dark:text-[#F4F1FF] bg-white/95 dark:bg-[#1B1736] border border-[#DDD5F0] dark:border-[#342D5C] hover:border-[#C49B4B] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
                        >
                          <span className="font-mono font-bold text-[#B58C43] dark:text-[#DFBE7A]">
                            G
                          </span>
                          <span>
                            {googleLoading
                              ? isAr
                                ? 'جارٍ الاتصال بـ Google...'
                                : 'Connecting to Google...'
                              : isAr
                                ? 'المتابعة بحساب Google كـ نزيل'
                                : 'Continue with Google as Guest'}
                          </span>
                        </button>
                      </form>
                    )}

                    {/* TAB 2: STAFF */}
                    {activeTab === 'staff' && (
                      <form onSubmit={handleStaffSubmit} className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                              {staffMode === 'register'
                                ? isAr
                                  ? 'تسجيل حساب موظف جديد'
                                  : 'Register Department Staff'
                                : staffNeedsClaim
                                  ? isAr
                                    ? 'تفعيل كلمة مرور الموظف لأول مرة'
                                    : 'Activate Staff Shift Access'
                                  : isAr
                                    ? 'تسجيل دخول موظف القسم'
                                    : 'Department Staff Sign-In'}
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {staffMode === 'register'
                                ? isAr
                                  ? 'أنشئ حسابك الوظيفي واختر قسمك للوصول المباشر لطابور التذاكر.'
                                  : 'Create your staff account and select your hotel department to access live operations.'
                                : isAr
                                  ? 'سجّل الدخول ببريد العمل أو اختر اسمك من قائمة المناوبين.'
                                  : 'Sign in with your work email or select your on-duty staff profile.'}
                            </p>
                          </div>

                          <div className="inline-flex p-0.5 bg-[#F4F0FA] dark:bg-[#0D0B1B] border border-[#E4DCF4] dark:border-[#2B254B] rounded-md text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setStaffMode('signin');
                                setError(null);
                              }}
                              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition-colors ${
                                staffMode === 'signin'
                                  ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/30'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {isAr ? 'دخول' : 'Sign In'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStaffMode('register');
                                setError(null);
                              }}
                              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition-colors ${
                                staffMode === 'register'
                                  ? 'bg-white dark:bg-[#2A1F57] text-[#1F1545] dark:text-white shadow-xs ring-1 ring-[#C8A253]/30'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {isAr ? 'حساب جديد' : 'Register'}
                            </button>
                          </div>
                        </div>

                        {staffMode === 'signin' ? (
                          <>
                            <div className="flex items-center gap-5 border-b border-[#ECE8F7] dark:border-[#262242] pb-2 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setStaffSignInMethod('roster');
                                  setError(null);
                                }}
                                className={`font-medium pb-1 cursor-pointer border-b-2 transition-colors ${
                                  staffSignInMethod === 'roster'
                                    ? 'border-[#C49B4B] text-[#1F1545] dark:text-white'
                                    : 'border-transparent text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isAr ? 'قائمة المناوبين' : 'Shift Roster'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setStaffSignInMethod('email');
                                  setError(null);
                                }}
                                className={`font-medium pb-1 cursor-pointer border-b-2 transition-colors ${
                                  staffSignInMethod === 'email'
                                    ? 'border-[#C49B4B] text-[#1F1545] dark:text-white'
                                    : 'border-transparent text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isAr ? 'البريد الوظيفي' : 'Work Email'}
                              </button>
                            </div>

                            {staffSignInMethod === 'roster' ? (
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-select"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr
                                    ? 'الموظف والقسم'
                                    : 'Staff Member & Department'}
                                </label>
                                <select
                                  id="staff-select"
                                  value={selectedStaffId}
                                  onChange={(e) => {
                                    setSelectedStaffId(e.target.value);
                                    setStaffPassword('');
                                    setStaffConfirmPassword('');
                                    setError(null);
                                  }}
                                  className={`${inputClass} cursor-pointer`}
                                >
                                  {(status?.staff_roster || []).map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name} — {DEPARTMENT_LABELS[lang][s.department]}{' '}
                                      ({s.is_claimed
                                        ? isAr
                                          ? 'مفعّل'
                                          : 'Active'
                                        : isAr
                                          ? 'تفعيل جديد'
                                          : 'First-Time Setup'}
                                      )
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-login-email"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'البريد الوظيفي' : 'Work Email'}
                                </label>
                                <input
                                  id="staff-login-email"
                                  type="email"
                                  required
                                  autoComplete="email"
                                  value={staffEmail}
                                  onChange={(e) => setStaffEmail(e.target.value)}
                                  placeholder="staff@lumiere-hotel.com"
                                  className={inputClass}
                                />
                              </div>
                            )}

                            <div className="space-y-1.5">
                              <label
                                htmlFor="staff-password"
                                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                              >
                                {staffNeedsClaim
                                  ? isAr
                                    ? 'إنشاء كلمة مرور الوردية (8+ أحرف)'
                                    : 'Create Shift Password (8+ chars)'
                                  : isAr
                                    ? 'كلمة المرور'
                                    : 'Password'}
                              </label>
                              <input
                                id="staff-password"
                                type="password"
                                required
                                minLength={staffNeedsClaim ? 8 : 1}
                                autoComplete={
                                  staffNeedsClaim
                                    ? 'new-password'
                                    : 'current-password'
                                }
                                value={staffPassword}
                                onChange={(e) => setStaffPassword(e.target.value)}
                                className={inputClass}
                              />
                            </div>

                            {staffNeedsClaim && (
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-confirm-password"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}
                                </label>
                                <input
                                  id="staff-confirm-password"
                                  type="password"
                                  required
                                  minLength={8}
                                  autoComplete="new-password"
                                  value={staffConfirmPassword}
                                  onChange={(e) =>
                                    setStaffConfirmPassword(e.target.value)
                                  }
                                  className={inputClass}
                                />
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-name"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'اسم الموظف الكامل' : 'Full Name'}
                                </label>
                                <input
                                  id="staff-reg-name"
                                  type="text"
                                  required
                                  autoComplete="name"
                                  value={staffFullName}
                                  onChange={(e) =>
                                    setStaffFullName(e.target.value)
                                  }
                                  placeholder={
                                    isAr ? 'مثال: عمر الشريف' : 'e.g., Omar El-Sharif'
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-dept"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'القسم الفندقي' : 'Department'}
                                </label>
                                <select
                                  id="staff-reg-dept"
                                  value={staffDepartment}
                                  onChange={(e) =>
                                    setStaffDepartment(
                                      e.target.value as Department
                                    )
                                  }
                                  className={`${compactInputClass} cursor-pointer`}
                                >
                                  {DEPARTMENTS.map((dept) => (
                                    <option key={dept} value={dept}>
                                      {DEPARTMENT_LABELS[lang][dept]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-email"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'البريد الوظيفي' : 'Work Email'}
                                </label>
                                <input
                                  id="staff-reg-email"
                                  type="email"
                                  required
                                  autoComplete="email"
                                  value={staffEmail}
                                  onChange={(e) => setStaffEmail(e.target.value)}
                                  placeholder="name@lumiere-hotel.com"
                                  className={compactInputClass}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-role"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'المسمى الوظيفي' : 'Role / Title'}
                                </label>
                                <input
                                  id="staff-reg-role"
                                  type="text"
                                  value={staffJobRole}
                                  onChange={(e) =>
                                    setStaffJobRole(e.target.value)
                                  }
                                  placeholder={
                                    isAr
                                      ? 'مثال: مشرف وردية'
                                      : 'e.g., Shift Specialist'
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-pass"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr
                                    ? 'كلمة المرور (8+ أحرف)'
                                    : 'Password (8+ chars)'}
                                </label>
                                <input
                                  id="staff-reg-pass"
                                  type="password"
                                  required
                                  minLength={8}
                                  autoComplete="new-password"
                                  value={staffPassword}
                                  onChange={(e) =>
                                    setStaffPassword(e.target.value)
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor="staff-reg-confirm"
                                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  {isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}
                                </label>
                                <input
                                  id="staff-reg-confirm"
                                  type="password"
                                  required
                                  minLength={8}
                                  autoComplete="new-password"
                                  value={staffConfirmPassword}
                                  onChange={(e) =>
                                    setStaffConfirmPassword(e.target.value)
                                  }
                                  className={compactInputClass}
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {error && (
                          <p
                            role="alert"
                            className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-3 py-2"
                          >
                            {error}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={submitting || googleLoading}
                          className="luxury-btn-primary w-full h-11 inline-flex items-center justify-center gap-2 text-sm font-medium text-white disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          {staffMode === 'register' ? (
                            <UserPlus className="w-4 h-4 text-[#EAD29D]" />
                          ) : (
                            <KeyRound className="w-4 h-4 text-[#EAD29D]" />
                          )}
                          <span>
                            {submitting
                              ? isAr
                                ? 'جارٍ المعالجة...'
                                : 'Processing...'
                              : staffMode === 'register'
                                ? isAr
                                  ? 'إنشاء حساب الموظف والدخول'
                                  : 'Register & Open Staff Queue'
                                : staffNeedsClaim
                                  ? isAr
                                    ? 'تفعيل الحساب والدخول للعمليات'
                                    : 'Activate & Open Staff Queue'
                                  : isAr
                                    ? 'تسجيل دخول الموظف'
                                    : 'Sign In to Staff Queue'}
                          </span>
                        </button>

                        <div className="relative py-1">
                          <div className="absolute inset-0 flex items-center">
                            <div className="w-full border-t border-[#E4DFF2] dark:border-[#2A2647]" />
                          </div>
                          <div className="relative flex justify-center text-[11px]">
                            <span className="px-2.5 bg-white dark:bg-[#131026] text-slate-500 dark:text-slate-400">
                              {isAr ? 'أو' : 'or'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={googleLoading || submitting}
                          onClick={() => void handleGoogleAuth('staff')}
                          className="w-full h-10 inline-flex items-center justify-center gap-2 text-xs font-medium text-[#1F1545] dark:text-[#F4F1FF] bg-white/95 dark:bg-[#1B1736] border border-[#DDD5F0] dark:border-[#342D5C] hover:border-[#C49B4B] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
                        >
                          <span className="font-mono font-bold text-[#B58C43] dark:text-[#DFBE7A]">
                            G
                          </span>
                          <span>
                            {googleLoading
                              ? isAr
                                ? 'جارٍ الاتصال بـ Google...'
                                : 'Connecting to Google...'
                              : isAr
                                ? 'المتابعة بحساب Google كـ موظف'
                                : 'Continue with Google as Staff'}
                          </span>
                        </button>
                      </form>
                    )}

                    {/* TAB 3: ADMIN / DUTY MANAGER — STRICTLY SIGN IN ONLY */}
                    {activeTab === 'admin' && (
                      <form onSubmit={handleAdminSubmit} className="space-y-4">
                        <div>
                          <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                            {isAr ? 'تسجيل دخول الأدمن' : 'Admin Sign-In'}
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {isAr
                              ? 'دخول مباشر لمدير المناوبة بكلمة مرور الأدمن المعتمدة (بدون إنشاء حساب).'
                              : 'Direct Duty Manager sign-in with the authorized Admin passcode.'}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="admin-password"
                            className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                          >
                            {isAr ? 'كلمة مرور الأدمن' : 'Admin Passcode'}
                          </label>
                          <input
                            id="admin-password"
                            type="password"
                            required
                            minLength={adminNeedsSetup ? 8 : 1}
                            autoComplete="current-password"
                            placeholder={
                              isAr
                                ? 'أدخل كلمة مرور الأدمن...'
                                : 'Enter Admin passcode...'
                            }
                            value={adminPassword}
                            onChange={(e) => setAdminPassword(e.target.value)}
                            className={inputClass}
                          />
                          {adminNeedsSetup && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                              {isAr
                                ? 'لتحديد كلمة المرور المعروفة للأدمن، أضف ADMIN_PASSCODE في Settings → Secrets، أو أدخل كلمة المرور هنا (8 أحرف على الأقل) لاعتمادها لمرة واحدة والدخول.'
                                : 'Set ADMIN_PASSCODE in Settings → Secrets for your fixed Admin passcode, or enter a passcode (8+ chars) once here to lock it in and sign in.'}
                            </p>
                          )}
                        </div>

                        {error && (
                          <p
                            role="alert"
                            className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-3 py-2"
                          >
                            {error}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={submitting}
                          className="luxury-btn-primary w-full h-11 inline-flex items-center justify-center gap-2 text-sm font-medium text-white disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          <Lock className="w-4 h-4 text-[#EAD29D]" />
                          <span>
                            {submitting
                              ? isAr
                                ? 'جارٍ التحقق...'
                                : 'Signing in...'
                              : isAr
                                ? 'تسجيل دخول الأدمن'
                                : 'Sign In as Admin'}
                          </span>
                        </button>
                      </form>
                    )}
                  </>
                )}
              </div>

              <div className="pt-5 mt-6 border-t border-[#ECE8F7] dark:border-[#262242] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {isAr
                    ? 'حماية كاملة بصلاحيات منفصلة لكل دور'
                    : 'Server-verified role-based access control'}
                </span>
                <span className="font-mono text-[#9A7431] dark:text-[#DFBE7A]">
                  {activeTab.toUpperCase()} PORTAL
                </span>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
