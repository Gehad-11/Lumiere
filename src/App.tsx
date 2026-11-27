import { signOut } from 'firebase/auth';
import { useCallback, useEffect, useState } from 'react';
import { AiAssistantPage } from './components/AiAssistantPage';
import { AmbientLavenderBackground } from './components/AmbientLavenderBackground';
import { DutyManagerPage } from './components/DutyManagerPage';
import { GuestConciergePage } from './components/GuestConciergePage';
import { HotelServicesPage } from './components/HotelServicesPage';
import { LoginPortal } from './components/LoginPortal';
import { StaffOperationsPage } from './components/StaffOperationsPage';
import { TopNav, type ActiveRoute } from './components/TopNav';
import type { Language, ThemeMode } from './i18n/translations';
import { auth } from './lib/firebase';
import type { AuthUser, GuestPortalResponse, Room } from './types';
import {
  apiFetch,
  setAuthToken,
  setUnauthorizedHandler,
} from './utils/apiClient';
import { playUrgentChime } from './utils/audioAlert';
import {
  connectStaffPushEventStream,
  getStaffPushStatus,
  registerLumiereServiceWorker,
  showServiceWorkerUrgentNotification,
} from './utils/pushNotifications';

function parseRoute(pathname: string): {
  route: ActiveRoute;
  roomNumber: string;
} {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/services') {
    return { route: 'services', roomNumber: '504' };
  }
  if (clean === '/assistant') {
    return { route: 'assistant', roomNumber: '504' };
  }
  if (clean === '/staff') {
    return { route: 'staff', roomNumber: '504' };
  }
  if (clean === '/manager') {
    return { route: 'manager', roomNumber: '504' };
  }
  const guestMatch = clean.match(/^\/guest\/([A-Za-z0-9-]+)$/);
  if (guestMatch) {
    return { route: 'guest', roomNumber: guestMatch[1] };
  }
  return { route: 'guest', roomNumber: '504' };
}

function resolveAllowedPath(user: AuthUser, rawPath: string): string {
  const parsed = parseRoute(rawPath);
  if (parsed.route === 'assistant') return '/assistant';
  if (user.role === 'guest') {
    const ownRoom = user.room_number || '504';
    if (parsed.route === 'services') return '/services';
    return `/guest/${ownRoom}`;
  }
  if (user.role === 'staff') {
    return '/staff';
  }
  // Admin strictly accesses Duty Manager Command Center (and AI Studio above)
  return '/manager';
}

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem('lumiere_theme');
  return stored === 'dark' ? 'dark' : 'light';
}

function readStoredLang(): Language {
  if (typeof window === 'undefined') return 'en';
  const stored = window.localStorage.getItem('lumiere_lang');
  return stored === 'ar' ? 'ar' : 'en';
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [pathname, setPathname] = useState<string>(() => {
    if (typeof window === 'undefined') return '/';
    return window.location.pathname || '/';
  });

  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
  const [lang, setLang] = useState<Language>(readStoredLang);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [lastRoomNumber, setLastRoomNumber] = useState<string>('504');
  const [urgentCount, setUrgentCount] = useState<number>(0);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [managerRefreshSignal, setManagerRefreshSignal] = useState<number>(0);
  const [isRefreshingManager, setIsRefreshingManager] =
    useState<boolean>(false);
  const [focusedTicketId, setFocusedTicketId] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('ticket');
    const num = raw && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
    return num && num > 0 ? num : null;
  });
  const [staffRefreshSignal, setStaffRefreshSignal] = useState<number>(0);

  // Sync Dark/Light mode onto <html> element
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('lumiere_theme', theme);
  }, [theme]);

  // Sync Arabic/English RTL/LTR direction and lang onto <html> element
  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    window.localStorage.setItem('lumiere_lang', lang);
  }, [lang]);

  // Wire global 401 handler so expired/revoked sessions return to LoginPortal cleanly
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setCurrentUser(null);
      setRooms([]);
      setUrgentCount(0);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const navigate = useCallback(
    (nextPath: string) => {
      const resolved = currentUser
        ? resolveAllowedPath(currentUser, nextPath)
        : nextPath;
      if (window.location.pathname !== resolved) {
        window.history.pushState({}, '', resolved);
      }
      setPathname(resolved);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [currentUser]
  );

  useEffect(() => {
    const onPopState = () => {
      const next = window.location.pathname || '/';
      if (currentUser) {
        const guarded = resolveAllowedPath(currentUser, next);
        if (guarded !== next) {
          window.history.replaceState({}, '', guarded);
        }
        setPathname(guarded);
      } else {
        setPathname(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [currentUser]);

  const handleAuthenticated = useCallback((token: string, user: AuthUser) => {
    setAuthToken(token);
    setCurrentUser(user);
    const defaultPath =
      user.role === 'admin'
        ? '/manager'
        : user.role === 'staff'
          ? '/staff'
          : `/guest/${user.room_number || '504'}`;
    if (user.room_number) {
      setLastRoomNumber(user.room_number);
    }
    if (window.location.pathname !== defaultPath) {
      window.history.pushState({}, '', defaultPath);
    }
    setPathname(defaultPath);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleLogout = useCallback(() => {
    void apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {
      // Ignore network errors on logout
    });
    void signOut(auth).catch(() => {
      // Ignore if signed in without Firebase Auth
    });
    setAuthToken(null);
    setCurrentUser(null);
    setRooms([]);
    setUrgentCount(0);
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setPathname('/');
  }, []);

  // Role-authorized initial data bootstrap
  useEffect(() => {
    if (!currentUser) return;
    const activeUser = currentUser;
    let cancelled = false;

    async function bootstrap() {
      try {
        if (activeUser.role === 'staff') {
          const ticketsRes = await apiFetch('/api/tickets');
          if (cancelled) return;
          if (ticketsRes.ok) {
            const tData = (await ticketsRes.json()) as {
              urgent_active_count: number;
            };
            setUrgentCount(tData.urgent_active_count);
          }
        } else if (activeUser.role === 'guest' && activeUser.room_number) {
          const guestRes = await apiFetch(
            `/api/guest/${encodeURIComponent(activeUser.room_number)}`
          );
          if (cancelled) return;
          if (guestRes.ok) {
            const gData = (await guestRes.json()) as GuestPortalResponse;
            setRooms([gData.room]);
          }
        }
      } catch {
        // Pages handle fetch errors gracefully
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  // Register Service Worker, listen for push click navigation, and connect live Staff Events stream
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'staff') return;

    void registerLumiereServiceWorker();

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        ticketId?: string;
      } | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'URGENT_TICKET_PUSH_RECEIVED') {
        setStaffRefreshSignal((n) => n + 1);
      } else if (msg.type === 'FOCUS_TICKET') {
        navigate('/staff');
        setStaffRefreshSignal((n) => n + 1);
        if (msg.ticketId && /^\d+$/.test(msg.ticketId)) {
          setFocusedTicketId(Number.parseInt(msg.ticketId, 10));
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    const disconnectStream = connectStaffPushEventStream({
      onUrgentAssigned: (payload) => {
        setStaffRefreshSignal((n) => n + 1);
        if (audioEnabled) {
          playUrgentChime();
        }
        void (async () => {
          const status = await getStaffPushStatus();
          if (status.permission === 'granted' && status.mode !== 'inactive') {
            await showServiceWorkerUrgentNotification({
              ...payload,
              lang,
            });
          }
        })();
      },
    });

    return () => {
      disconnectStream();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [currentUser, audioEnabled, lang, navigate]);

  // Unauthenticated state -> render dedicated role-based Login Portal
  if (!currentUser) {
    return (
      <div className="relative min-h-screen text-[#141326] dark:text-[#F1EFFA] flex flex-col transition-colors duration-200">
        <AmbientLavenderBackground />
        <LoginPortal
          theme={theme}
          lang={lang}
          onThemeChange={setTheme}
          onLangChange={setLang}
          onAuthenticated={handleAuthenticated}
        />
      </div>
    );
  }

  const guardedPath = resolveAllowedPath(currentUser, pathname);
  const parsed = parseRoute(guardedPath);
  const currentRoomNumber =
    currentUser.role === 'guest'
      ? currentUser.room_number || '504'
      : parsed.route === 'guest'
        ? parsed.roomNumber
        : lastRoomNumber;
  const currentRoomObj =
    rooms.find((r) => r.room_number === currentRoomNumber) || null;

  return (
    <div className="relative min-h-screen text-[#141326] dark:text-[#F1EFFA] flex flex-col transition-colors duration-200">
      <AmbientLavenderBackground />

      <TopNav
        user={currentUser}
        activeRoute={parsed.route}
        currentRoomNumber={currentRoomNumber}
        urgentCount={urgentCount}
        audioEnabled={audioEnabled}
        theme={theme}
        lang={lang}
        onToggleAudio={() => setAudioEnabled((prev) => !prev)}
        onThemeChange={setTheme}
        onLangChange={setLang}
        onNavigate={(path) => navigate(path)}
        onLogout={handleLogout}
        onRefreshManager={() => setManagerRefreshSignal((n) => n + 1)}
        isRefreshingManager={isRefreshingManager}
      />

      <div className="flex-1">
        {parsed.route === 'guest' && currentUser.role === 'guest' && (
          <GuestConciergePage
            roomNumber={currentRoomNumber}
            lang={lang}
            onNavigateToServices={() => navigate('/services')}
          />
        )}
        {parsed.route === 'services' && currentUser.role === 'guest' && (
          <HotelServicesPage
            room={currentRoomObj}
            roomNumber={currentRoomNumber}
            lang={lang}
            onNavigateToConcierge={() =>
              navigate(`/guest/${currentRoomNumber}`)
            }
          />
        )}
        {parsed.route === 'assistant' && (
          <AiAssistantPage user={currentUser} lang={lang} />
        )}
        {parsed.route === 'staff' && currentUser.role === 'staff' && (
          <StaffOperationsPage
            currentUser={currentUser}
            audioEnabled={audioEnabled}
            lang={lang}
            focusedTicketId={focusedTicketId}
            refreshSignal={staffRefreshSignal}
            onClearFocusedTicket={() => setFocusedTicketId(null)}
            onUrgentCountChange={setUrgentCount}
          />
        )}
        {parsed.route === 'manager' && currentUser.role === 'admin' && (
          <DutyManagerPage
            currentUser={currentUser}
            refreshSignal={managerRefreshSignal}
            theme={theme}
            lang={lang}
            onLoadingChange={setIsRefreshingManager}
            onUrgentCountChange={setUrgentCount}
          />
        )}
      </div>
    </div>
  );
}

