import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  evaluateAutoEscalation,
  runSlaMonitorSweep,
} from '../agents/escalationEngine.ts';
import type { ConciergePipelineFn } from '../agents/conciergePipeline.ts';
import {
  clearGeminiModelCooldowns,
  extractJsonObject,
  formatGeminiHttpError,
  isModelInQuotaCooldown,
  parseGeminiError,
  runWithModelFallback,
} from '../agents/geminiClient.ts';
import { HotelRepository, initDatabase } from '../db/database.ts';
import { seedDatabaseIfEmpty } from '../db/seed.ts';
import { retrieveHotelKnowledge } from '../rag/retriever.ts';
import { createApiRouter } from '../routes/api.ts';

describe('Lumière Hotel Operations API & Lifecycle Tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let repo: HotelRepository;

  const deterministicTestPipeline: ConciergePipelineFn = async ({
    message,
  }) => {
    const lower = message.toLowerCase();
    if (lower.includes('breakfast') && lower.includes('time')) {
      return {
        is_actionable: false,
        department: 'Concierge',
        priority: 'Low',
        sentiment: 'Neutral',
        ai_summary: 'Informational breakfast hours inquiry',
        reply:
          'Breakfast is served daily at Le Jardin Conservatory from 06:30 to 10:30 (until 11:00 on weekends).',
        recommended_upsell: null,
        rag_sources: ['Breakfast & Signature Restaurants'],
      };
    }

    if (lower.includes('leak') || lower.includes('ac')) {
      return {
        is_actionable: true,
        department: 'Maintenance',
        priority: lower.includes('leak') ? 'Urgent' : 'High',
        sentiment: lower.includes('unacceptable') ? 'Angry' : 'Frustrated',
        ai_summary: 'HVAC or plumbing fault reported in Suite 504',
        reply:
          'We sincerely apologize for the discomfort. An engineer has been dispatched to Suite 504 immediately.',
        recommended_upsell: null,
        rag_sources: ['24/7 Engineering, Security & Medical Assistance'],
      };
    }

    return {
      is_actionable: true,
      department: 'Housekeeping',
      priority: 'Medium',
      sentiment: 'Positive',
      ai_summary: 'Deliver extra fresh towels to Suite 504',
      reply:
        'Certainly, Ms. Rostova. Housekeeping has been notified and will bring fresh towels promptly.',
      recommended_upsell: null,
      rag_sources: ['Housekeeping, Evening Turndown & Pillow Menu'],
    };
  };

  let adminToken: string;
  let staffToken: string;
  let staffId: number;
  let guest504Token: string;

  function authHeaders(token: string, json = false): Record<string, string> {
    return json
      ? {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        }
      : { Authorization: `Bearer ${token}` };
  }

  before(async () => {
    const db = initDatabase(':memory:');
    seedDatabaseIfEmpty(db);
    repo = new HotelRepository(db);

    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter(repo, deterministicTestPipeline));

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // 1. Lock Duty Manager (Admin) passcode once & verify direct sign-in
    const adminSetupRes = await fetch(`${baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'TestAdminPassword!99',
      }),
    });
    assert.equal(adminSetupRes.status, 201);

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login/admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'TestAdminPassword!99',
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminLoginData = (await adminLoginRes.json()) as { token: string };
    adminToken = adminLoginData.token;

    // 2. Claim a Department Staff account
    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    const statusData = (await statusRes.json()) as {
      staff_roster: Array<{ id: number; name: string }>;
    };
    staffId = statusData.staff_roster[0].id;

    const staffClaimRes = await fetch(`${baseUrl}/api/auth/staff/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staff_id: staffId,
        password: 'StaffShiftPassword!22',
      }),
    });
    assert.equal(staffClaimRes.status, 201);
    const staffClaimData = (await staffClaimRes.json()) as { token: string };
    staffToken = staffClaimData.token;

    // 3. Sign in Guest for Suite 504 (Elena Rostova)
    const guestLoginRes = await fetch(`${baseUrl}/api/auth/login/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_number: '504', last_name: 'Rostova' }),
    });
    assert.equal(guestLoginRes.status, 200);
    const guestLoginData = (await guestLoginRes.json()) as { token: string };
    guest504Token = guestLoginData.token;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    repo.getDb().close();
  });

  it('enforces 401 unauthenticated and 403 RBAC / resource-ownership boundaries', async () => {
    // Unauthenticated access denied
    assert.equal((await fetch(`${baseUrl}/api/tickets`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/manager/overview`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/guest/504`)).status, 401);

    // Guest 504 cannot access another room (510), staff queue, or manager overview
    assert.equal(
      (
        await fetch(`${baseUrl}/api/guest/510`, {
          headers: authHeaders(guest504Token),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/tickets`, {
          headers: authHeaders(guest504Token),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/manager/overview`, {
          headers: authHeaders(guest504Token),
        })
      ).status,
      403
    );

    // Staff cannot access manager overview or guest concierge directly
    assert.equal(
      (
        await fetch(`${baseUrl}/api/manager/overview`, {
          headers: authHeaders(staffToken),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/guest/504`, {
          headers: authHeaders(staffToken),
        })
      ).status,
      403
    );

    // Admin cannot impersonate a guest, submit guest requests, or operate the staff queue directly
    assert.equal(
      (
        await fetch(`${baseUrl}/api/guest/504`, {
          headers: authHeaders(adminToken),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/guest/504/service-request`, {
          method: 'POST',
          headers: authHeaders(adminToken, true),
          body: JSON.stringify({
            service_title: 'Extra pillows',
            department: 'Housekeeping',
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/tickets`, {
          headers: authHeaders(adminToken),
        })
      ).status,
      403
    );

    // One-time admin setup cannot be re-claimed once configured
    const duplicateSetup = await fetch(`${baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rogue User',
        email: 'rogue@example.com',
        password: 'AnotherPassword!88',
      }),
    });
    assert.equal(duplicateSetup.status, 409);
  });

  it('returns health check and seeded Suite 504 guest profile', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      rooms_seeded: number;
    };
    assert.equal(health.status, 'ok');
    assert.ok(health.rooms_seeded >= 6);

    const guestRes = await fetch(`${baseUrl}/api/guest/504`, {
      headers: authHeaders(guest504Token),
    });
    assert.equal(guestRes.status, 200);
    const guestData = (await guestRes.json()) as {
      room: { room_number: string; vip_status: boolean };
      chat_history: unknown[];
      tickets: unknown[];
    };
    assert.equal(guestData.room.room_number, '504');
    assert.equal(guestData.room.vip_status, true);
    assert.ok(guestData.chat_history.length > 0);
  });

  it('retrieves relevant hotel knowledge base chunks via RAG retriever', async () => {
    const chunks = await retrieveHotelKnowledge(
      'What time is breakfast served?',
      2
    );
    assert.ok(chunks.length > 0);
    assert.equal(chunks[0].id, 'kb-breakfast-dining');
  });

  it('answers informational guest question without creating a ticket', async () => {
    const res = await fetch(`${baseUrl}/api/guest/504/chat`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({ message: 'What time is breakfast served?' }),
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as {
      ticket: unknown;
      triage: { is_actionable: boolean };
    };
    assert.equal(data.triage.is_actionable, false);
    assert.equal(data.ticket, null);
  });

  it('runs full ticket lifecycle: create -> assign -> in progress -> resolve -> verify', async () => {
    // 1. Guest sends actionable request
    const chatRes = await fetch(`${baseUrl}/api/guest/504/chat`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({
        message: 'Please send extra bath towels to Suite 504.',
      }),
    });
    assert.equal(chatRes.status, 201);
    const chatData = (await chatRes.json()) as {
      ticket: { id: number; department: string; status: string };
    };
    assert.ok(chatData.ticket);
    assert.equal(chatData.ticket.department, 'Housekeeping');
    assert.equal(chatData.ticket.status, 'Pending');

    const ticketId = chatData.ticket.id;

    // 2. Staff assigns ticket
    const assignRes = await fetch(`${baseUrl}/api/tickets/${ticketId}/status`, {
      method: 'PATCH',
      headers: authHeaders(staffToken, true),
      body: JSON.stringify({
        status: 'Assigned',
        assigned_staff: 'Sofia Morales',
      }),
    });
    assert.equal(assignRes.status, 200);
    const assigned = (await assignRes.json()) as {
      ticket: { status: string; assigned_staff: string };
    };
    assert.equal(assigned.ticket.status, 'Assigned');
    assert.equal(assigned.ticket.assigned_staff, 'Sofia Morales');

    // 3. Staff starts work
    const startRes = await fetch(`${baseUrl}/api/tickets/${ticketId}/status`, {
      method: 'PATCH',
      headers: authHeaders(staffToken, true),
      body: JSON.stringify({ status: 'In Progress' }),
    });
    assert.equal(startRes.status, 200);

    // 4. Staff marks resolved
    const resolveRes = await fetch(
      `${baseUrl}/api/tickets/${ticketId}/status`,
      {
        method: 'PATCH',
        headers: authHeaders(staffToken, true),
        body: JSON.stringify({ status: 'Resolved' }),
      }
    );
    assert.equal(resolveRes.status, 200);

    // 5. Guest verifies resolution
    const verifyRes = await fetch(`${baseUrl}/api/tickets/${ticketId}/verify`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({
        satisfied: true,
        feedback: 'Delivered swiftly, thank you.',
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verified = (await verifyRes.json()) as {
      ticket: { status: string };
    };
    assert.equal(verified.ticket.status, 'Verified');
  });

  it('auto-escalates urgent/angry tickets and supports Duty Manager resolution', async () => {
    const decision = evaluateAutoEscalation({
      priority: 'Urgent',
      sentiment: 'Angry',
      vip_status: true,
    });
    assert.equal(decision.is_escalated, true);

    const chatRes = await fetch(`${baseUrl}/api/guest/504/chat`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({
        message:
          'The AC is leaking water onto the carpet, this is completely unacceptable!',
      }),
    });
    assert.equal(chatRes.status, 201);
    const created = (await chatRes.json()) as {
      ticket: { id: number; priority: string; is_escalated: boolean };
    };
    assert.equal(created.ticket.priority, 'Urgent');
    assert.equal(created.ticket.is_escalated, true);

    // Duty Manager overview includes the escalated ticket and D3 operations heatmap data
    const overviewRes = await fetch(`${baseUrl}/api/manager/overview`, {
      headers: authHeaders(adminToken),
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      kpis: { urgent_count: number; total_open_tickets: number; total_tickets: number };
      escalation_feed: Array<{ id: number }>;
      operations_heatmap: {
        time_buckets: string[];
        priority_buckets: string[];
        by_time_window: Array<{
          department: string;
          bucket: string;
          ticket_count: number;
          avg_response_mins: number;
          bottleneck_score: number;
        }>;
        by_priority: Array<{
          department: string;
          bucket: string;
          ticket_count: number;
          avg_response_mins: number;
          bottleneck_score: number;
        }>;
        department_totals: Array<{ department: string; ticket_count: number }>;
        bottleneck_summary: {
          primary_bottleneck_department: string | null;
          slowest_department: string | null;
          highest_influx_department: string | null;
          max_cell_influx: number;
          max_cell_response_mins: number;
        };
      };
    };
    assert.ok(overview.kpis.urgent_count >= 1);
    assert.ok(overview.escalation_feed.some((t) => t.id === created.ticket.id));
    assert.equal(overview.operations_heatmap.time_buckets.length, 6);
    assert.equal(overview.operations_heatmap.priority_buckets.length, 4);
    assert.equal(overview.operations_heatmap.by_time_window.length, 36);
    assert.equal(overview.operations_heatmap.by_priority.length, 24);
    assert.equal(overview.operations_heatmap.department_totals.length, 6);
    const totalFromTimeMatrix = overview.operations_heatmap.by_time_window.reduce(
      (sum, c) => sum + c.ticket_count,
      0
    );
    const totalFromPriorityMatrix = overview.operations_heatmap.by_priority.reduce(
      (sum, c) => sum + c.ticket_count,
      0
    );
    assert.equal(totalFromTimeMatrix, overview.kpis.total_tickets);
    assert.equal(totalFromPriorityMatrix, overview.kpis.total_tickets);
    assert.ok(overview.operations_heatmap.bottleneck_summary.primary_bottleneck_department);
    assert.ok(overview.operations_heatmap.bottleneck_summary.max_cell_influx >= 1);
    assert.ok(overview.operations_heatmap.bottleneck_summary.max_cell_response_mins >= 1);

    // Duty Manager resolves & de-escalates
    const mgrRes = await fetch(
      `${baseUrl}/api/manager/escalations/${created.ticket.id}/resolve`,
      {
        method: 'POST',
        headers: authHeaders(adminToken, true),
        body: JSON.stringify({
          resolution_notes:
            'Engineering repaired the condensate drain, housekeeping steamed the carpet, and complimentary champagne was delivered.',
        }),
      }
    );
    assert.equal(mgrRes.status, 200);
    const resolved = (await mgrRes.json()) as {
      ticket: { status: string; is_escalated: boolean };
    };
    assert.equal(resolved.ticket.status, 'Resolved');
    assert.equal(resolved.ticket.is_escalated, false);
  });

  it('auto-escalates open tickets that breach their SLA deadline', () => {
    const overdueTicket = repo.createTicket({
      room_number: '101',
      guest_name: 'Marcus Vance',
      raw_message: 'Need extra coat hangers.',
      ai_summary: 'Deliver extra wooden coat hangers to Room 101',
      department: 'Housekeeping',
      priority: 'Low',
      sentiment: 'Neutral',
      is_escalated: false,
      sla_deadline: new Date(Date.now() - 5 * 60_000).toISOString(),
    });

    const escalated = runSlaMonitorSweep(repo);
    assert.ok(escalated.some((t) => t.id === overdueTicket.id));
    const reloaded = repo.getTicketById(overdueTicket.id);
    assert.equal(reloaded?.is_escalated, true);
  });

  it('dispatches direct hotel service catalog requests in Arabic and escalates urgent ones', async () => {
    const res = await fetch(`${baseUrl}/api/guest/504/service-request`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({
        service_title: 'جلسة مساج علاجي عميق (60 دقيقة)',
        department: 'Concierge',
        priority: 'Medium',
        preferred_time: 'هذا المساء (19:00)',
        notes: 'زيت اللافندر',
        language: 'ar',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      ticket: { id: number; department: string; is_escalated: boolean };
      ai_message: { content: string };
    };
    assert.equal(body.ticket.department, 'Concierge');
    assert.equal(body.ticket.is_escalated, false);
    assert.ok(body.ai_message.content.includes('تم استلام طلبك'));

    const urgentRes = await fetch(`${baseUrl}/api/guest/504/service-request`, {
      method: 'POST',
      headers: authHeaders(guest504Token, true),
      body: JSON.stringify({
        service_title: 'On-Call Multilingual Physician & Medical Aid',
        department: 'Security',
        priority: 'Urgent',
        language: 'en',
      }),
    });
    assert.equal(urgentRes.status, 201);
    const urgentBody = (await urgentRes.json()) as {
      ticket: { is_escalated: boolean; priority: string };
    };
    assert.equal(urgentBody.ticket.priority, 'Urgent');
    assert.equal(urgentBody.ticket.is_escalated, true);
  });

  it('allows Admin to reset staff access and revokes session token on logout', async () => {
    const resetRes = await fetch(
      `${baseUrl}/api/manager/staff/${staffId}/reset-access`,
      {
        method: 'POST',
        headers: authHeaders(adminToken),
      }
    );
    assert.equal(resetRes.status, 200);

    // Logout revokes token immediately
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: authHeaders(guest504Token),
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutRes = await fetch(`${baseUrl}/api/guest/504`, {
      headers: authHeaders(guest504Token),
    });
    assert.equal(afterLogoutRes.status, 401);
  });

  it('supports normal Guest and Staff registration with email/password sign-in and AI route auth guards', async () => {
    // 1. Register a brand new Guest account
    const guestRegRes = await fetch(`${baseUrl}/api/auth/register/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Nadia Mansour',
        email: 'nadia.mansour@example.com',
        password: 'GuestPassword!2026',
        room_type: 'Suite',
      }),
    });
    assert.equal(guestRegRes.status, 201);
    const guestRegData = (await guestRegRes.json()) as {
      token: string;
      user: { role: string; room_number: string };
    };
    assert.equal(guestRegData.user.role, 'guest');
    assert.ok(guestRegData.user.room_number);

    // Duplicate email rejected with 409
    const dupGuestRes = await fetch(`${baseUrl}/api/auth/register/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Nadia Mansour',
        email: 'nadia.mansour@example.com',
        password: 'GuestPassword!2026',
      }),
    });
    assert.equal(dupGuestRes.status, 409);

    // Registered Guest can sign in with email & password and access only their allocated suite
    const guestEmailLogin = await fetch(`${baseUrl}/api/auth/login/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nadia.mansour@example.com',
        password: 'GuestPassword!2026',
      }),
    });
    assert.equal(guestEmailLogin.status, 200);
    const guestLoginBody = (await guestEmailLogin.json()) as {
      token: string;
      user: { room_number: string };
    };
    const ownSuiteRes = await fetch(
      `${baseUrl}/api/guest/${guestLoginBody.user.room_number}`,
      { headers: authHeaders(guestLoginBody.token) }
    );
    assert.equal(ownSuiteRes.status, 200);
    const otherSuiteRes = await fetch(`${baseUrl}/api/guest/504`, {
      headers: authHeaders(guestLoginBody.token),
    });
    assert.equal(otherSuiteRes.status, 403);

    // 2. Register a brand new Staff account
    const staffRegRes = await fetch(`${baseUrl}/api/auth/register/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Tarek Hassan',
        email: 'tarek.hassan@lumiere-hotel.com',
        department: 'Concierge',
        role: 'Night Concierge',
        password: 'StaffPassword!2026',
      }),
    });
    assert.equal(staffRegRes.status, 201);

    const staffEmailLogin = await fetch(`${baseUrl}/api/auth/login/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tarek.hassan@lumiere-hotel.com',
        password: 'StaffPassword!2026',
      }),
    });
    assert.equal(staffEmailLogin.status, 200);
    const staffBody = (await staffEmailLogin.json()) as { token: string };

    // New staff can read tickets queue but is denied admin manager overview
    assert.equal(
      (
        await fetch(`${baseUrl}/api/tickets`, {
          headers: authHeaders(staffBody.token),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/manager/overview`, {
          headers: authHeaders(staffBody.token),
        })
      ).status,
      403
    );

    // 3. AI endpoints enforce authentication & input validation
    assert.equal(
      (
        await fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'Hello' }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/ai/transcribe`, {
          method: 'POST',
          headers: authHeaders(guestLoginBody.token, true),
          body: JSON.stringify({ audio_base64: '' }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/ai/search`, {
          method: 'POST',
          headers: authHeaders(guestLoginBody.token, true),
          body: JSON.stringify({ query: '' }),
        })
      ).status,
      400
    );

    // 4. Staff Web Push notification endpoints enforce staff-only RBAC & endpoint validation
    assert.equal(
      (await fetch(`${baseUrl}/api/push/vapid-public-key`)).status,
      401
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/push/vapid-public-key`, {
          headers: authHeaders(guestLoginBody.token),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/push/vapid-public-key`, {
          headers: authHeaders(adminToken),
        })
      ).status,
      403
    );

    const vapidRes = await fetch(`${baseUrl}/api/push/vapid-public-key`, {
      headers: authHeaders(staffBody.token),
    });
    assert.equal(vapidRes.status, 200);
    const vapidData = (await vapidRes.json()) as {
      public_key: string;
      subscribed_count: number;
    };
    assert.ok(vapidData.public_key && vapidData.public_key.length > 20);
    assert.equal(vapidData.subscribed_count, 0);

    // Reject non-HTTPS / private / non-allowlisted push endpoints
    for (const badEndpoint of [
      'http://127.0.0.1:8080/push',
      'https://169.254.169.254/latest/meta-data',
      'https://untrusted.example.com/push',
    ]) {
      const badRes = await fetch(`${baseUrl}/api/push/subscribe`, {
        method: 'POST',
        headers: authHeaders(staffBody.token, true),
        body: JSON.stringify({
          subscription: {
            endpoint: badEndpoint,
            keys: {
              p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
              auth: 'tBHItJI5svbpez7KI4CCXg',
            },
          },
        }),
      });
      assert.equal(badRes.status, 400);
    }

    // Accept valid HTTPS browser push subscription and support unsubscribe
    const validEndpoint = 'https://fcm.googleapis.com/fcm/send/lumiere-test-sub-001';
    const subRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: authHeaders(staffBody.token, true),
      body: JSON.stringify({
        subscription: {
          endpoint: validEndpoint,
          keys: {
            p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
            auth: 'tBHItJI5svbpez7KI4CCXg',
          },
        },
      }),
    });
    assert.equal(subRes.status, 201);

    const vapidAfterRes = await fetch(`${baseUrl}/api/push/vapid-public-key`, {
      headers: authHeaders(staffBody.token),
    });
    const vapidAfterData = (await vapidAfterRes.json()) as {
      subscribed_count: number;
    };
    assert.equal(vapidAfterData.subscribed_count, 1);

    const unsubRes = await fetch(`${baseUrl}/api/push/unsubscribe`, {
      method: 'POST',
      headers: authHeaders(staffBody.token, true),
      body: JSON.stringify({ endpoint: validEndpoint }),
    });
    assert.equal(unsubRes.status, 200);
    const unsubData = (await unsubRes.json()) as { removed_count: number };
    assert.equal(unsubData.removed_count, 1);
  });

  it('extracts fenced JSON, parses WebSocket error objects cleanly, and falls back across Gemini models', async () => {
    // 1. Strip markdown code fences around JSON output
    const fenced = '```json\n{"is_actionable":true,"reply":"Done"}\n```';
    const parsed = extractJsonObject(fenced);
    assert.equal(parsed.is_actionable, true);
    assert.equal(parsed.reply, 'Done');

    // 2. Parse non-Error WebSocket ErrorEvent objects cleanly (never "[object Object]")
    const wsErr = {
      type: 'error',
      error: { message: 'Unexpected server response: 404' },
    };
    const info = parseGeminiError(wsErr);
    assert.equal(info.code, 404);
    assert.ok(!info.message.includes('[object Object]'));
    const formattedAr = formatGeminiHttpError(wsErr, 'ar');
    assert.equal(formattedAr.httpStatus, 502);
    assert.equal(formattedAr.retryable, true);

    // 3. Fallback automatically on 404 NOT_FOUND or empty/malformed output
    const attempted: string[] = [];
    const { result, modelUsed } = await runWithModelFallback(
      ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      async (model) => {
        attempted.push(model);
        if (model === 'gemini-4-hydrogen') {
          throw new Error('Gemini returned an empty response for chat.');
        }
        return 'Recovered reply';
      },
      { maxAttemptsPerModel: 1 }
    );
    assert.equal(result, 'Recovered reply');
    assert.equal(modelUsed, 'gemini-3.1-flash-lite');
    assert.deepEqual(attempted, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);

    // 4. 429 RESOURCE_EXHAUSTED puts exhausted model into cooldown so next call routes straight to fallback
    clearGeminiModelCooldowns();
    const firstPass: string[] = [];
    const r1 = await runWithModelFallback(
      ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      async (model) => {
        firstPass.push(model);
        if (model === 'gemini-4-hydrogen') {
          throw new Error(
            '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded per day","details":[{"retryDelay":"83878s"}]}}'
          );
        }
        return 'Lite reply 1';
      },
      { maxAttemptsPerModel: 1 }
    );
    assert.equal(r1.modelUsed, 'gemini-3.1-flash-lite');
    assert.deepEqual(firstPass, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
    assert.equal(isModelInQuotaCooldown('gemini-4-hydrogen'), true);

    const secondPass: string[] = [];
    const r2 = await runWithModelFallback(
      ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      async (model) => {
        secondPass.push(model);
        return 'Lite reply 2';
      },
      { maxAttemptsPerModel: 1 }
    );
    assert.equal(r2.modelUsed, 'gemini-3.1-flash-lite');
    assert.deepEqual(secondPass, ['gemini-3.1-flash-lite']);
    clearGeminiModelCooldowns();
  });
});


