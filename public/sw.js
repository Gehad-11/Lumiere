/* Lumière Hotel & Suites — Staff Urgent Ticket Push Service Worker */

const SW_VERSION = 'lumiere-sw-v1';
const DEDUPE_WINDOW_MS = 15000;
const recentNotificationTags = new Map();

function pruneOldTags(now) {
  for (const [tag, ts] of recentNotificationTags.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) {
      recentNotificationTags.delete(tag);
    }
  }
}

function shouldSkipDuplicate(tag) {
  if (!tag) return false;
  const now = Date.now();
  pruneOldTags(now);
  const lastShown = recentNotificationTags.get(tag);
  if (lastShown && now - lastShown < DEDUPE_WINDOW_MS) {
    return true;
  }
  recentNotificationTags.set(tag, now);
  return false;
}

function normalizeUrgentPayload(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const ticketId =
    typeof data.ticketId === 'number' || typeof data.ticketId === 'string'
      ? String(data.ticketId)
      : '';
  const roomNumber =
    typeof data.roomNumber === 'string' ? data.roomNumber : '';
  const department =
    typeof data.department === 'string' ? data.department : 'Operations';
  const assignedStaff =
    typeof data.assignedStaff === 'string' ? data.assignedStaff : '';
  const title =
    typeof data.title === 'string' && data.title.trim()
      ? data.title.trim()
      : `Urgent Ticket${ticketId ? ` #${ticketId}` : ''}${roomNumber ? ` · Room ${roomNumber}` : ''}`;
  const body =
    typeof data.body === 'string' && data.body.trim()
      ? data.body.trim()
      : 'An urgent hotel guest request requires immediate attention.';
  const tag =
    typeof data.tag === 'string' && data.tag.trim()
      ? data.tag.trim()
      : ticketId
        ? `lumiere-urgent-ticket-${ticketId}`
        : `lumiere-urgent-${Date.now()}`;
  const url =
    typeof data.url === 'string' && data.url.startsWith('/')
      ? data.url
      : ticketId
        ? `/staff?ticket=${encodeURIComponent(ticketId)}`
        : '/staff';
  const isArabic = data.lang === 'ar';

  return {
    ticketId,
    roomNumber,
    department,
    assignedStaff,
    title,
    body,
    tag,
    url,
    isArabic,
  };
}

async function displayUrgentNotification(rawPayload, options = {}) {
  const payload = normalizeUrgentPayload(rawPayload);

  if (!options.force && shouldSkipDuplicate(payload.tag)) {
    return;
  }

  const notificationOptions = {
    body: payload.body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: payload.tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [220, 100, 220, 100, 320],
    timestamp: Date.now(),
    data: {
      url: payload.url,
      ticketId: payload.ticketId,
      roomNumber: payload.roomNumber,
      department: payload.department,
      assignedStaff: payload.assignedStaff,
    },
    actions: [
      {
        action: 'open',
        title: payload.isArabic ? 'فتح التذكرة' : 'Open Ticket',
      },
      {
        action: 'dismiss',
        title: payload.isArabic ? 'تجاهل' : 'Dismiss',
      },
    ],
  };

  await self.registration.showNotification(payload.title, notificationOptions);

  // Notify open app tabs so the Staff Operations Queue refreshes immediately
  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  for (const client of windowClients) {
    client.postMessage({
      type: 'URGENT_TICKET_PUSH_RECEIVED',
      payload,
    });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle real Web Push events delivered by the browser push service even when tabs are unfocused or closed
self.addEventListener('push', (event) => {
  let parsed = {};
  if (event.data) {
    try {
      parsed = event.data.json();
    } catch {
      parsed = { body: event.data.text() };
    }
  }

  event.waitUntil(displayUrgentNotification(parsed));
});

// Handle messages from the frontend (e.g., authenticated WebSocket background-tab fallback & health ping)
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (msg.type === 'PING' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ type: 'PONG', version: SW_VERSION });
    return;
  }

  if (msg.type === 'SHOW_URGENT_NOTIFICATION' && msg.payload) {
    event.waitUntil(
      displayUrgentNotification(msg.payload, { force: Boolean(msg.force) })
    );
  }
});

// Focus the existing Staff Operations tab (or open a new one) when a staff member clicks the alert
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const data = event.notification.data || {};
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/')
      ? data.url
      : '/staff';
  const ticketId = data.ticketId ? String(data.ticketId) : '';

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const origin = self.location.origin;

      for (const client of windowClients) {
        if (client.url.startsWith(origin) && 'focus' in client) {
          await client.focus();
          client.postMessage({
            type: 'FOCUS_TICKET',
            ticketId,
            url: targetUrl,
          });
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
