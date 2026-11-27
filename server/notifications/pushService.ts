import type http from 'node:http';
import * as webpush from 'web-push';
import { WebSocket, WebSocketServer } from 'ws';
import { verifySessionToken } from '../auth/authService.ts';
import type { HotelRepository, PushSubscriptionRow } from '../db/database.ts';
import type { AuthUser, Department, TicketRecord } from '../types.ts';

export interface UrgentPushPayload {
  title: string;
  body: string;
  ticketId: number | string;
  roomNumber: string;
  department: Department;
  priority: string;
  assignedStaff: string | null;
  url: string;
  tag: string;
  lang?: 'en' | 'ar';
}

export interface ValidatedSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Official browser Web Push service host suffixes (prevents SSRF to internal/arbitrary hosts)
const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
  'web.push.apple.com',
  'push.opera.com',
  'push.samsungosp.com',
];

function isAllowedPushHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (!lower || lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return false;
  }
  // Reject IPv4 or IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower) || lower.includes(':')) {
    return false;
  }
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`)
  );
}

const BASE64URL_RE = /^[A-Za-z0-9_-]{16,256}$/;

export function validatePushSubscriptionInput(
  raw: unknown
): ValidatedSubscriptionInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };

  if (typeof obj.endpoint !== 'string') return null;
  const endpoint = obj.endpoint.trim();
  if (!endpoint || endpoint.length > 2048) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== 'https:') return null;
  if (parsedUrl.username || parsedUrl.password) return null;
  if (!isAllowedPushHost(parsedUrl.hostname)) return null;

  const p256dh =
    typeof obj.keys?.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const auth = typeof obj.keys?.auth === 'string' ? obj.keys.auth.trim() : '';

  if (!BASE64URL_RE.test(p256dh) || !BASE64URL_RE.test(auth)) {
    return null;
  }

  return {
    endpoint: parsedUrl.toString(),
    p256dh,
    auth,
  };
}

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function getOrInitVapidConfig(repo: HotelRepository): VapidConfig {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() || 'mailto:concierge@lumiere-hotel.com';

  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  let storedPublic = repo.getAppSetting('vapid_public_key');
  let storedPrivate = repo.getAppSetting('vapid_private_key');

  if (!storedPublic || !storedPrivate) {
    const generated = webpush.generateVAPIDKeys();
    storedPublic = generated.publicKey;
    storedPrivate = generated.privateKey;
    repo.setAppSetting('vapid_public_key', storedPublic);
    repo.setAppSetting('vapid_private_key', storedPrivate);
  }

  return {
    publicKey: storedPublic,
    privateKey: storedPrivate,
    subject,
  };
}

// --- Real-time Authenticated Staff Events Hub (/api/staff-events) ---

interface ConnectedStaffSocket {
  ws: WebSocket;
  user: AuthUser;
}

const connectedStaffSockets = new Set<ConnectedStaffSocket>();

function sendSocketJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachStaffEventsServer(
  httpServer: http.Server,
  repo: HotelRepository
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname !== '/api/staff-events') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    let entry: ConnectedStaffSocket | null = null;

    const authTimeout = setTimeout(() => {
      if (!entry && ws.readyState === WebSocket.OPEN) {
        sendSocketJson(ws, { type: 'error', message: 'Authentication timeout.' });
        ws.close(4001, 'Auth timeout');
      }
    }, 10_000);

    const cleanup = () => {
      clearTimeout(authTimeout);
      if (entry) {
        connectedStaffSockets.delete(entry);
        entry = null;
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    ws.on('message', (raw) => {
      let msg: { type?: string; token?: string };
      try {
        msg = JSON.parse(raw.toString('utf8')) as { type?: string; token?: string };
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        sendSocketJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'auth' && !entry) {
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const verified = token ? verifySessionToken(repo, token) : null;
        if (!verified || verified.user.role !== 'staff') {
          sendSocketJson(ws, {
            type: 'error',
            message: 'Staff authentication required for live alert stream.',
          });
          ws.close(4003, 'Forbidden');
          return;
        }
        clearTimeout(authTimeout);
        entry = { ws, user: verified.user };
        connectedStaffSockets.add(entry);
        sendSocketJson(ws, {
          type: 'ready',
          staff_name: verified.user.name,
          department: verified.user.department ?? null,
        });
      }
    });
  });

  return wss;
}

export function broadcastUrgentEventToStaffSockets(params: {
  assignedStaff?: string | null;
  department?: Department | null;
  payload: UrgentPushPayload;
}): number {
  const targetName = params.assignedStaff?.trim().toLowerCase() || null;
  const targetDept = params.department || null;
  let delivered = 0;

  for (const client of connectedStaffSockets) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const matchesName =
      targetName !== null && client.user.name.trim().toLowerCase() === targetName;
    const matchesDept =
      targetName === null &&
      targetDept !== null &&
      client.user.department === targetDept;

    if (matchesName || matchesDept) {
      sendSocketJson(client.ws, {
        type: 'urgent_ticket_assigned',
        payload: params.payload,
      });
      delivered += 1;
    }
  }

  return delivered;
}

async function sendWebPushToSubscriptions(
  repo: HotelRepository,
  subscriptions: PushSubscriptionRow[],
  payload: UrgentPushPayload
): Promise<{ sent: number; failed: number }> {
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const vapid = getOrInitVapidConfig(repo);
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          body,
          {
            TTL: 300,
            urgency: 'high',
            vapidDetails: {
              subject: vapid.subject,
              publicKey: vapid.publicKey,
              privateKey: vapid.privateKey,
            },
          }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode = (err as { statusCode?: number } | null)?.statusCode;
        // Clean up permanently expired or revoked subscriptions
        if (statusCode === 404 || statusCode === 410) {
          repo.deletePushSubscriptionByEndpoint(sub.endpoint);
        } else {
          console.warn(
            `[WebPush] Delivery failed (status=${statusCode ?? 'unknown'}) for staff=${sub.staff_name}`
          );
        }
      }
    })
  );

  return { sent, failed };
}

export function buildUrgentTicketPayload(
  ticket: TicketRecord,
  options?: { isAssignment?: boolean }
): UrgentPushPayload {
  const isAssignment = Boolean(options?.isAssignment && ticket.assigned_staff);
  const title = isAssignment
    ? `Urgent Ticket #${ticket.id} Assigned · Room ${ticket.room_number}`
    : `Urgent ${ticket.department} Alert · Room ${ticket.room_number}`;
  const body = isAssignment
    ? `${ticket.ai_summary} — Assigned to ${ticket.assigned_staff} (${ticket.guest_name})`
    : `${ticket.ai_summary} — ${ticket.guest_name} (Ticket #${ticket.id})`;

  return {
    title,
    body,
    ticketId: ticket.id,
    roomNumber: ticket.room_number,
    department: ticket.department,
    priority: ticket.priority,
    assignedStaff: ticket.assigned_staff,
    url: `/staff?ticket=${ticket.id}`,
    tag: `lumiere-urgent-ticket-${ticket.id}`,
  };
}

export async function dispatchUrgentTicketPush(
  repo: HotelRepository,
  ticket: TicketRecord,
  options?: { isAssignment?: boolean }
): Promise<{ pushSent: number; socketsNotified: number }> {
  if (ticket.priority !== 'Urgent') {
    return { pushSent: 0, socketsNotified: 0 };
  }
  if (ticket.status === 'Resolved' || ticket.status === 'Verified') {
    return { pushSent: 0, socketsNotified: 0 };
  }

  const payload = buildUrgentTicketPayload(ticket, options);

  // Target the explicitly assigned staff member if assigned; otherwise target department subscribers
  const targetSubs = ticket.assigned_staff
    ? repo.listPushSubscriptionsForStaffName(ticket.assigned_staff)
    : repo.listPushSubscriptionsForDepartment(ticket.department);

  const socketsNotified = broadcastUrgentEventToStaffSockets({
    assignedStaff: ticket.assigned_staff,
    department: ticket.department,
    payload,
  });

  const { sent: pushSent } = await sendWebPushToSubscriptions(
    repo,
    targetSubs,
    payload
  );

  return { pushSent, socketsNotified };
}

export async function dispatchTestPushForStaff(
  repo: HotelRepository,
  staff: AuthUser,
  lang: 'en' | 'ar' = 'en'
): Promise<{
  pushSent: number;
  pushFailed: number;
  socketsNotified: number;
  payload: UrgentPushPayload;
}> {
  const isAr = lang === 'ar';
  const payload: UrgentPushPayload = {
    title: isAr
      ? `تنبيه تجريبي عاجل · ${staff.name}`
      : `Test Urgent Dispatch · ${staff.name}`,
    body: isAr
      ? 'إشعارات التذاكر العاجلة مفعّلة بنجاح حتى عندما تكون علامة التبويب غير نشطة.'
      : 'Browser push alerts are active. You will be alerted immediately when an urgent ticket is assigned to you—even if this tab is unfocused.',
    ticketId: 'test',
    roomNumber: '504',
    department: staff.department || 'Concierge',
    priority: 'Urgent',
    assignedStaff: staff.name,
    url: '/staff',
    tag: `lumiere-urgent-test-${Date.now()}`,
    lang,
  };

  const subs = repo.listPushSubscriptionsForStaffName(staff.name);
  const socketsNotified = broadcastUrgentEventToStaffSockets({
    assignedStaff: staff.name,
    department: staff.department ?? null,
    payload,
  });

  const { sent, failed } = await sendWebPushToSubscriptions(repo, subs, payload);
  return {
    pushSent: sent,
    pushFailed: failed,
    socketsNotified,
    payload,
  };
}
