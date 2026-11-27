import { apiFetch, getAuthToken } from './apiClient';

export type PushAlertMode =
  | 'unsupported'
  | 'denied'
  | 'inactive'
  | 'web-push'
  | 'sw-live';

export interface UrgentNotificationPayload {
  title: string;
  body: string;
  ticketId: number | string;
  roomNumber: string;
  department: string;
  priority: string;
  assignedStaff?: string | null;
  url?: string;
  tag?: string;
  lang?: 'en' | 'ar';
}

export interface PushStatusState {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  mode: PushAlertMode;
  endpoint: string | null;
}

const SW_PREF_KEY = 'lumiere_staff_push_enabled';

export function isServiceWorkerPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'Notification' in window
  );
}

export function isPushEnabledPreference(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SW_PREF_KEY) === 'true';
}

function setPushEnabledPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  if (enabled) {
    window.localStorage.setItem(SW_PREF_KEY, 'true');
  } else {
    window.localStorage.removeItem(SW_PREF_KEY);
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerLumiereServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    return registration;
  } catch (err) {
    console.warn('[Lumière SW] Registration failed:', err);
    return null;
  }
}

export async function getStaffPushStatus(): Promise<PushStatusState> {
  if (!isServiceWorkerPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      mode: 'unsupported',
      endpoint: null,
    };
  }

  const permission = Notification.permission;
  if (permission === 'denied') {
    return {
      supported: true,
      permission,
      mode: 'denied',
      endpoint: null,
    };
  }

  const reg = await navigator.serviceWorker.getRegistration('/');
  if (reg && 'pushManager' in reg) {
    try {
      const existing = await reg.pushManager.getSubscription();
      if (existing && permission === 'granted') {
        return {
          supported: true,
          permission,
          mode: 'web-push',
          endpoint: existing.endpoint,
        };
      }
    } catch {
      // Ignore pushManager inspection errors in restricted preview frames
    }
  }

  if (permission === 'granted' && isPushEnabledPreference()) {
    return {
      supported: true,
      permission,
      mode: 'sw-live',
      endpoint: null,
    };
  }

  return {
    supported: true,
    permission,
    mode: 'inactive',
    endpoint: null,
  };
}

export async function enableStaffPushNotifications(): Promise<PushStatusState> {
  if (!isServiceWorkerPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      mode: 'unsupported',
      endpoint: null,
    };
  }

  const registration = await registerLumiereServiceWorker();
  if (!registration) {
    throw new Error('Unable to register Service Worker for push alerts.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    setPushEnabledPreference(false);
    return {
      supported: true,
      permission,
      mode: permission === 'denied' ? 'denied' : 'inactive',
      endpoint: null,
    };
  }

  // Wait until the Service Worker is active
  const readyReg = await navigator.serviceWorker.ready;
  setPushEnabledPreference(true);

  // Attempt native Web Push (VAPID) subscription so alerts arrive even if all tabs are closed
  if ('pushManager' in readyReg) {
    try {
      const keyRes = await apiFetch('/api/push/vapid-public-key');
      if (keyRes.ok) {
        const { public_key } = (await keyRes.json()) as { public_key: string };
        let subscription = await readyReg.pushManager.getSubscription();
        if (!subscription && public_key) {
          subscription = await readyReg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(public_key),
          });
        }
        if (subscription) {
          const subJson = subscription.toJSON();
          const saveRes = await apiFetch('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify({ subscription: subJson }),
          });
          if (saveRes.ok) {
            return {
              supported: true,
              permission: 'granted',
              mode: 'web-push',
              endpoint: subscription.endpoint,
            };
          }
        }
      }
    } catch (err) {
      // Fall back cleanly to Service Worker + live WebSocket notifications (e.g. inside preview iframes or browsers without FCM)
      console.warn(
        '[Lumière SW] Native PushManager subscribe unavailable; using Service Worker background alerts:',
        err
      );
    }
  }

  return {
    supported: true,
    permission: 'granted',
    mode: 'sw-live',
    endpoint: null,
  };
}

export async function disableStaffPushNotifications(): Promise<PushStatusState> {
  setPushEnabledPreference(false);

  if (!isServiceWorkerPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      mode: 'unsupported',
      endpoint: null,
    };
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (reg && 'pushManager' in reg) {
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        await apiFetch('/api/push/unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        }).catch(() => {
          // Ignore server cleanup errors
        });
      }
    }
  } catch {
    // Ignore unsubscribe errors
  }

  return {
    supported: true,
    permission: Notification.permission,
    mode: Notification.permission === 'denied' ? 'denied' : 'inactive',
    endpoint: null,
  };
}

export async function showServiceWorkerUrgentNotification(
  payload: UrgentNotificationPayload,
  options?: { force?: boolean }
): Promise<boolean> {
  if (!isServiceWorkerPushSupported() || Notification.permission !== 'granted') {
    return false;
  }

  try {
    const reg =
      (await navigator.serviceWorker.getRegistration('/')) ||
      (await registerLumiereServiceWorker());

    const activeWorker = reg?.active || navigator.serviceWorker.controller;
    if (activeWorker) {
      activeWorker.postMessage({
        type: 'SHOW_URGENT_NOTIFICATION',
        payload,
        force: Boolean(options?.force),
      });
      return true;
    }

    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: '/icon.svg',
        badge: '/icon.svg',
        tag: payload.tag || `lumiere-urgent-ticket-${payload.ticketId}`,
        requireInteraction: true,
        data: {
          url: payload.url || `/staff?ticket=${payload.ticketId}`,
          ticketId: String(payload.ticketId),
        },
      });
      return true;
    }
  } catch (err) {
    console.warn('[Lumière SW] Unable to show notification:', err);
  }

  return false;
}

export async function triggerTestStaffPush(
  lang: 'en' | 'ar'
): Promise<{ deliveredVia: 'web-push' | 'sw-live' | 'none' }> {
  const res = await apiFetch('/api/push/test', {
    method: 'POST',
    body: JSON.stringify({ language: lang }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Unable to trigger test push alert.');
  }

  const data = (await res.json()) as {
    push_sent: number;
    sockets_notified: number;
    payload: UrgentNotificationPayload;
  };

  if (data.push_sent > 0) {
    return { deliveredVia: 'web-push' };
  }

  // If browser isn't subscribed to cloud push (or PushManager unavailable), trigger via active Service Worker directly
  const shown = await showServiceWorkerUrgentNotification(data.payload, {
    force: true,
  });
  return { deliveredVia: shown ? 'sw-live' : 'none' };
}

export function connectStaffPushEventStream(callbacks: {
  onUrgentAssigned: (payload: UrgentNotificationPayload) => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};

  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const connect = () => {
    if (closed) return;
    const token = getAuthToken();
    if (!token) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/staff-events`;

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      return;
    }

    ws.onopen = () => {
      if (closed || !ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'auth', token }));
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          payload?: UrgentNotificationPayload;
        };
        if (msg.type === 'urgent_ticket_assigned' && msg.payload) {
          callbacks.onUrgentAssigned(msg.payload);
        }
      } catch {
        // Ignore malformed socket frames
      }
    };

    ws.onclose = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (!closed && getAuthToken()) {
        reconnectTimer = setTimeout(connect, 4000);
      }
    };

    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (pingTimer) clearInterval(pingTimer);
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
  };
}
