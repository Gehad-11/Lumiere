import express, { type Request, type Response } from 'express';
import {
  runConciergeAndTriagePipeline,
  type ConciergePipelineFn,
} from '../agents/conciergePipeline.ts';
import {
  computeSlaDeadline,
  evaluateAutoEscalation,
  runSlaMonitorSweep,
} from '../agents/escalationEngine.ts';
import { formatGeminiHttpError } from '../agents/geminiClient.ts';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import type { HotelRepository } from '../db/database.ts';
import {
  DEPARTMENTS,
  PRIORITIES,
  SENTIMENTS,
  TICKET_STATUSES,
  type Department,
  type Priority,
  type Sentiment,
  type TicketRecord,
  type TicketStatus,
} from '../types.ts';
import { dispatchUrgentTicketPush } from '../notifications/pushService.ts';
import { createAiRouter } from './ai.ts';
import { createAuthRouter } from './auth.ts';
import { createPushRouter } from './push.ts';

function parsePositiveInt(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function isEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[]
): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function createApiRouter(
  repo: HotelRepository,
  pipelineFn: ConciergePipelineFn = runConciergeAndTriagePipeline
): express.Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(repo);

  function canAccessRoom(req: AuthenticatedRequest, roomNumber: string): boolean {
    if (!req.authUser) return false;
    return req.authUser.role === 'guest' && req.authUser.room_number === roomNumber;
  }

  // Public auth endpoints (/api/auth/*)
  router.use('/auth', createAuthRouter(repo));

  // Authenticated Gemini AI Assistant, Search Grounding & Audio Transcription (/api/ai/*)
  router.use('/ai', createAiRouter(repo));

  // Staff-only Web Push Notification Subscriptions & Alerts (/api/push/*)
  router.use('/push', createPushRouter(repo));

  // GET /api/health
  router.get('/health', (_req: Request, res: Response) => {
    const rooms = repo.listRooms();
    res.json({
      status: 'ok',
      service: 'Lumière Hotel Operations API',
      rooms_seeded: rooms.length,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/rooms — Admin & Staff only (Guests cannot enumerate other suites)
  router.get(
    '/rooms',
    requireAuth,
    requireRole('admin', 'staff'),
    (_req: AuthenticatedRequest, res: Response) => {
      const rooms = repo.listRooms();
      res.json({ rooms });
    }
  );

  // GET /api/staff — Admin & Staff only
  router.get(
    '/staff',
    requireAuth,
    requireRole('admin', 'staff'),
    (req: AuthenticatedRequest, res: Response) => {
      const deptParam = req.query.department;
      const department = isEnumValue(deptParam, DEPARTMENTS)
        ? deptParam
        : undefined;
      const staff = repo.listStaff(department);
      res.json({ staff });
    }
  );

  // GET /api/guest/:room_number — Guest (own room only)
  router.get(
    '/guest/:room_number',
    requireAuth,
    requireRole('guest'),
    (req: AuthenticatedRequest, res: Response) => {
      const roomNumber = String(req.params.room_number || '').trim();
      if (!roomNumber || roomNumber.length > 16) {
        res.status(400).json({ error: 'Invalid room number.' });
        return;
      }
      if (!canAccessRoom(req, roomNumber)) {
        res.status(403).json({
          error: 'Guests may only access their own registered suite.',
        });
        return;
      }

      runSlaMonitorSweep(repo);
      const room = repo.getRoomByNumber(roomNumber);
      if (!room) {
        res.status(404).json({ error: `Room ${roomNumber} not found.` });
        return;
      }

      const chat_history = repo.getChatHistory(roomNumber);
      const tickets = repo.getTicketsByRoom(roomNumber);

      res.json({
        room,
        chat_history,
        tickets,
      });
    }
  );

  // POST /api/guest/:room_number/chat — Guest (own room only)
  router.post(
    '/guest/:room_number/chat',
    requireAuth,
    requireRole('guest'),
    async (req: AuthenticatedRequest, res: Response) => {
      const roomNumber = String(req.params.room_number || '').trim();
      const rawMessage =
        typeof req.body?.message === 'string' ? req.body.message.trim() : '';

      if (!roomNumber || roomNumber.length > 16) {
        res.status(400).json({ error: 'Invalid room number.' });
        return;
      }
      if (!canAccessRoom(req, roomNumber)) {
        res.status(403).json({
          error: 'Guests may only send messages from their own registered suite.',
        });
        return;
      }
      if (!rawMessage || rawMessage.length > 2000) {
      res
        .status(400)
        .json({ error: 'Message must be between 1 and 2,000 characters.' });
      return;
    }

    const room = repo.getRoomByNumber(roomNumber);
    if (!room) {
      res.status(404).json({ error: `Room ${roomNumber} not found.` });
      return;
    }

    const recentHistory = repo.getChatHistory(roomNumber, 10);
    const language = req.body?.language === 'ar' ? 'ar' : 'en';

    try {
      const triage = await pipelineFn({
        room,
        message: rawMessage,
        recentHistory,
        language,
      });

      let createdTicket: TicketRecord | null = null;

      if (triage.is_actionable) {
        const escalation = evaluateAutoEscalation({
          priority: triage.priority,
          sentiment: triage.sentiment,
          vip_status: room.vip_status,
        });

        const slaDeadline = computeSlaDeadline(triage.priority);

        createdTicket = repo.createTicket({
          room_number: room.room_number,
          guest_name: room.guest_name,
          raw_message: rawMessage,
          ai_summary: triage.ai_summary,
          department: triage.department,
          priority: triage.priority,
          sentiment: triage.sentiment,
          status: 'Pending',
          assigned_staff: null,
          is_escalated: escalation.is_escalated,
          escalation_reason: escalation.escalation_reason,
          sla_deadline: slaDeadline,
        });

        repo.addAuditLog({
          ticket_id: createdTicket.id,
          action: 'Ticket Created',
          actor: 'Lumière Triage Agent',
          details: `Routed Room ${room.room_number} request to ${createdTicket.department} (${createdTicket.priority} priority, ${createdTicket.sentiment} sentiment).`,
        });

        if (escalation.is_escalated) {
          repo.addAuditLog({
            ticket_id: createdTicket.id,
            action: 'Auto-Escalated',
            actor: 'Lumière Escalation Engine',
            details: `Escalated Ticket #${createdTicket.id} (Room ${room.room_number}): ${escalation.escalation_reason}`,
          });
        }

        if (createdTicket.priority === 'Urgent') {
          void dispatchUrgentTicketPush(repo, createdTicket, {
            isAssignment: Boolean(createdTicket.assigned_staff),
          }).catch((pushErr) => {
            console.warn('[WebPush] Failed to dispatch urgent guest ticket push:', pushErr);
          });
        }
      }

      const guestMessage = repo.addChatMessage({
        room_number: room.room_number,
        sender: 'guest',
        content: rawMessage,
        linked_ticket_id: createdTicket?.id ?? null,
      });

      const fullReply = triage.recommended_upsell
        ? `${triage.reply}\n\n${triage.recommended_upsell}`
        : triage.reply;

      const aiMessage = repo.addChatMessage({
        room_number: room.room_number,
        sender: 'ai',
        content: fullReply,
        linked_ticket_id: createdTicket?.id ?? null,
      });

      res.status(201).json({
        guest_message: guestMessage,
        ai_message: aiMessage,
        ticket: createdTicket,
        triage: {
          is_actionable: triage.is_actionable,
          department: triage.department,
          priority: triage.priority,
          sentiment: triage.sentiment,
          ai_summary: triage.ai_summary,
          rag_sources: triage.rag_sources,
        },
      });
    } catch (err) {
      const formatted = formatGeminiHttpError(err, language);
      res.status(formatted.httpStatus).json({
        error: formatted.message,
        retryable: formatted.retryable,
      });
    }
  });

  // POST /api/guest/:room_number/service-request — Guest (own room only)
  router.post(
    '/guest/:room_number/service-request',
    requireAuth,
    requireRole('guest'),
    (req: AuthenticatedRequest, res: Response) => {
      const roomNumber = String(req.params.room_number || '').trim();
      if (!roomNumber || roomNumber.length > 16) {
        res.status(400).json({ error: 'Invalid room number.' });
        return;
      }
      if (!canAccessRoom(req, roomNumber)) {
        res.status(403).json({
          error: 'Guests may only dispatch services for their own suite.',
        });
        return;
      }

      const room = repo.getRoomByNumber(roomNumber);
      if (!room) {
        res.status(404).json({ error: `Room ${roomNumber} not found.` });
        return;
      }

      const serviceTitle =
        typeof req.body?.service_title === 'string'
          ? req.body.service_title.trim().slice(0, 160)
          : '';
      const departmentRaw = req.body?.department;
      const priorityRaw = req.body?.priority;
      const preferredTime =
        typeof req.body?.preferred_time === 'string'
          ? req.body.preferred_time.trim().slice(0, 80)
          : '';
      const notes =
        typeof req.body?.notes === 'string'
          ? req.body.notes.trim().slice(0, 800)
          : '';
      const language = req.body?.language === 'ar' ? 'ar' : 'en';

      if (!serviceTitle) {
        res.status(400).json({ error: 'Service title is required.' });
        return;
      }
      if (!isEnumValue(departmentRaw, DEPARTMENTS)) {
        res.status(400).json({ error: 'Invalid department.' });
        return;
      }

      const priority: Priority = isEnumValue(priorityRaw, PRIORITIES)
        ? priorityRaw
        : 'Medium';
      const sentiment: Sentiment = priority === 'Urgent' ? 'Frustrated' : 'Positive';

      const detailParts = [serviceTitle];
      if (preferredTime) detailParts.push(`Timing: ${preferredTime}`);
      if (notes) detailParts.push(`Notes: ${notes}`);
      const rawMessage = detailParts.join(' — ');
      const aiSummary = `${serviceTitle} for ${room.room_type} ${room.room_number}${
        preferredTime ? ` (${preferredTime})` : ''
      }`.slice(0, 180);

      const escalation = evaluateAutoEscalation({
        priority,
        sentiment,
        vip_status: room.vip_status,
      });

      const ticket = repo.createTicket({
        room_number: room.room_number,
        guest_name: room.guest_name,
        raw_message: rawMessage,
        ai_summary: aiSummary,
        department: departmentRaw,
        priority,
        sentiment,
        status: 'Pending',
        assigned_staff: null,
        is_escalated: escalation.is_escalated,
        escalation_reason: escalation.escalation_reason,
        sla_deadline: computeSlaDeadline(priority),
      });

      repo.addAuditLog({
        ticket_id: ticket.id,
        action: 'Service Catalog Dispatch',
        actor: `${room.guest_name} (Guest)`,
        details: `Booked "${serviceTitle}" for Room ${room.room_number} → ${ticket.department} (${ticket.priority} priority).`,
      });

      if (escalation.is_escalated) {
        repo.addAuditLog({
          ticket_id: ticket.id,
          action: 'Auto-Escalated',
          actor: 'Lumière Escalation Engine',
          details: `Escalated Ticket #${ticket.id} (Room ${room.room_number}): ${escalation.escalation_reason}`,
        });
      }

      if (ticket.priority === 'Urgent') {
        void dispatchUrgentTicketPush(repo, ticket, {
          isAssignment: Boolean(ticket.assigned_staff),
        }).catch((pushErr) => {
          console.warn('[WebPush] Failed to dispatch urgent service ticket push:', pushErr);
        });
      }

      const guestMsg = repo.addChatMessage({
        room_number: room.room_number,
        sender: 'guest',
        content: rawMessage,
        linked_ticket_id: ticket.id,
      });

      const confirmationText =
        language === 'ar'
          ? `تم استلام طلبك (${serviceTitle}) بنجاح وتوجيهه مباشرة إلى قسم ${ticket.department} برقم التذكرة #${ticket.id}. سيتولى فريقنا تنفيذ الطلب في أقرب وقت ممكن.`
          : `Your request for ${serviceTitle} has been dispatched directly to ${ticket.department} (Ticket #${ticket.id}). Our team is attending to ${room.room_type} ${room.room_number} promptly.`;

      const aiMsg = repo.addChatMessage({
        room_number: room.room_number,
        sender: 'ai',
        content: confirmationText,
        linked_ticket_id: ticket.id,
      });

      res.status(201).json({
        ticket,
        guest_message: guestMsg,
        ai_message: aiMsg,
      });
    }
  );

  // POST /api/tickets/:ticket_id/verify — Guest (own ticket only)
  router.post(
    '/tickets/:ticket_id/verify',
    requireAuth,
    requireRole('guest'),
    (req: AuthenticatedRequest, res: Response) => {
      const ticketId = parsePositiveInt(String(req.params.ticket_id || ''));
      if (!ticketId) {
        res.status(400).json({ error: 'Invalid ticket ID.' });
        return;
      }

      const existing = repo.getTicketById(ticketId);
      if (!existing) {
        res.status(404).json({ error: `Ticket #${ticketId} not found.` });
        return;
      }
      if (!canAccessRoom(req, existing.room_number)) {
        res.status(403).json({
          error: 'Guests may only verify tickets belonging to their own suite.',
        });
        return;
      }

    if (existing.status !== 'Resolved') {
      res.status(409).json({
        error: `Ticket #${ticketId} must be in Resolved state before guest verification (currently ${existing.status}).`,
      });
      return;
    }

    const satisfied = req.body?.satisfied !== false;
    const feedback =
      typeof req.body?.feedback === 'string'
        ? req.body.feedback.trim().slice(0, 1000)
        : '';

    if (satisfied) {
      const updated = repo.updateTicketStatus({
        ticket_id: ticketId,
        status: 'Verified',
        is_escalated: false,
      });

      repo.addAuditLog({
        ticket_id: ticketId,
        action: 'Ticket Verified',
        actor: `${existing.guest_name} (Guest)`,
        details: feedback
          ? `Guest verified resolution for Room ${existing.room_number}: "${feedback}"`
          : `Guest confirmed resolution of Ticket #${ticketId} in Room ${existing.room_number}.`,
      });

      repo.addChatMessage({
        room_number: existing.room_number,
        sender: 'ai',
        content: `Thank you for confirming, ${existing.guest_name}. We are delighted that Ticket #${ticketId} (${existing.department}) met your expectations. Please let me know whenever we may assist you further.`,
        linked_ticket_id: ticketId,
      });

      res.json({ ticket: updated });
      return;
    }

    // Reopen and escalate when guest is unsatisfied
    const updated = repo.updateTicketStatus({
      ticket_id: ticketId,
      status: 'In Progress',
      is_escalated: true,
      escalation_reason: feedback
        ? `Guest reopened resolved ticket: ${feedback}`
        : 'Guest reported issue was not fully resolved upon verification',
    });

    repo.addAuditLog({
      ticket_id: ticketId,
      action: 'Ticket Reopened & Escalated',
      actor: `${existing.guest_name} (Guest)`,
      details: feedback
        ? `Guest reopened Ticket #${ticketId}: "${feedback}"`
        : `Guest reopened Ticket #${ticketId} and flagged Duty Manager escalation.`,
    });

    repo.addChatMessage({
      room_number: existing.room_number,
      sender: 'ai',
      content: `My sincere apologies, ${existing.guest_name}. I have reopened Ticket #${ticketId} and escalated it immediately to our Duty Manager and ${existing.department} supervisor to make this right right away.`,
      linked_ticket_id: ticketId,
    });

    res.json({ ticket: updated });
  });

  // GET /api/tickets — Department Staff ONLY
  router.get(
    '/tickets',
    requireAuth,
    requireRole('staff'),
    (req: AuthenticatedRequest, res: Response) => {
      runSlaMonitorSweep(repo);

    const deptRaw = req.query.department;
    const prioRaw = req.query.priority;
    const statusRaw = req.query.status;
    const searchRaw =
      typeof req.query.search === 'string'
        ? req.query.search.slice(0, 120)
        : undefined;

    const department =
      deptRaw && deptRaw !== 'All' && isEnumValue(deptRaw, DEPARTMENTS)
        ? (deptRaw as Department)
        : undefined;
    const priority =
      prioRaw && prioRaw !== 'All' && isEnumValue(prioRaw, PRIORITIES)
        ? (prioRaw as Priority)
        : undefined;
    const status =
      statusRaw && statusRaw !== 'All' && isEnumValue(statusRaw, TICKET_STATUSES)
        ? (statusRaw as TicketStatus)
        : undefined;

    const tickets = repo.listTickets({
      department,
      priority,
      status,
      search: searchRaw,
    });

    const urgent_active_count = tickets.filter(
      (t) =>
        t.priority === 'Urgent' &&
        t.status !== 'Resolved' &&
        t.status !== 'Verified'
    ).length;

    const staff = repo.listStaff();

    res.json({
      tickets,
      urgent_active_count,
      staff,
    });
  });

  // PATCH /api/tickets/:ticket_id/status — Department Staff ONLY
  router.patch(
    '/tickets/:ticket_id/status',
    requireAuth,
    requireRole('staff'),
    (req: AuthenticatedRequest, res: Response) => {
      const ticketId = parsePositiveInt(String(req.params.ticket_id || ''));
      if (!ticketId) {
        res.status(400).json({ error: 'Invalid ticket ID.' });
        return;
      }

      const existing = repo.getTicketById(ticketId);
      if (!existing) {
        res.status(404).json({ error: `Ticket #${ticketId} not found.` });
        return;
      }

      const nextStatus = req.body?.status;
      if (!isEnumValue(nextStatus, TICKET_STATUSES)) {
        res.status(400).json({
          error: `Invalid status. Must be one of: ${TICKET_STATUSES.join(', ')}.`,
        });
        return;
      }

      const assignedStaff =
        typeof req.body?.assigned_staff === 'string' &&
        req.body.assigned_staff.trim().length > 0
          ? req.body.assigned_staff.trim().slice(0, 100)
          : req.authUser?.role === 'staff'
            ? req.authUser.name
            : existing.assigned_staff;

      const actor =
        req.authUser?.name ||
        assignedStaff ||
        `${existing.department} Staff`;

    const notes =
      typeof req.body?.notes === 'string'
        ? req.body.notes.trim().slice(0, 500)
        : '';

    const updated = repo.updateTicketStatus({
      ticket_id: ticketId,
      status: nextStatus,
      assigned_staff: assignedStaff,
    });

    repo.addAuditLog({
      ticket_id: ticketId,
      action: `Status → ${nextStatus}`,
      actor,
      details: notes
        ? `Ticket #${ticketId} (Room ${existing.room_number}) moved from ${existing.status} to ${nextStatus}. Note: ${notes}`
        : `Ticket #${ticketId} (Room ${existing.room_number}) moved from ${existing.status} to ${nextStatus}${assignedStaff ? ` (Assigned: ${assignedStaff})` : ''}.`,
    });

    if (nextStatus === 'Assigned' && existing.status !== 'Assigned') {
      repo.addChatMessage({
        room_number: existing.room_number,
        sender: 'staff',
        content: `${existing.department} update (${assignedStaff || 'Team Member'}): I have accepted your request (Ticket #${ticketId}) and am preparing to assist Room ${existing.room_number} now.`,
        linked_ticket_id: ticketId,
      });
    } else if (nextStatus === 'Resolved' && existing.status !== 'Resolved') {
      repo.addChatMessage({
        room_number: existing.room_number,
        sender: 'staff',
        content: `${existing.department} update (${assignedStaff || 'Team Member'}): Ticket #${ticketId} has been completed for Room ${existing.room_number}. Please use "Confirm & Verify Resolution" in your request tracker if everything is to your satisfaction.`,
        linked_ticket_id: ticketId,
      });
    }

    // Notify the assigned staff member via Web Push & live staff socket when an Urgent ticket is assigned
    const wasNewlyAssignedToStaff =
      updated &&
      updated.priority === 'Urgent' &&
      updated.assigned_staff &&
      (updated.status === 'Assigned' || updated.status === 'In Progress') &&
      (existing.assigned_staff !== updated.assigned_staff ||
        (existing.status === 'Pending' && updated.status === 'Assigned'));

    if (wasNewlyAssignedToStaff && updated) {
      void dispatchUrgentTicketPush(repo, updated, {
        isAssignment: true,
      }).catch((pushErr) => {
        console.warn('[WebPush] Failed to notify assigned staff:', pushErr);
      });
    }

    res.json({ ticket: updated });
  });

  // GET /api/manager/overview — Admin (Duty Manager) ONLY
  router.get(
    '/manager/overview',
    requireAuth,
    requireRole('admin'),
    (_req: AuthenticatedRequest, res: Response) => {
      runSlaMonitorSweep(repo);

    const allTickets = repo.listTickets();
    const openTickets = allTickets.filter(
      (t) => t.status !== 'Resolved' && t.status !== 'Verified'
    );
    const urgentCount = openTickets.filter((t) => t.priority === 'Urgent').length;
    const escalatedFeed = allTickets.filter(
      (t) =>
        (t.is_escalated || t.sentiment === 'Angry' || t.sentiment === 'Frustrated') &&
        t.status !== 'Verified'
    );

    // Average resolution time in minutes across resolved/verified tickets
    const resolvedTickets = allTickets.filter((t) => t.resolved_at !== null);
    let avgResolutionMins = 0;
    if (resolvedTickets.length > 0) {
      const totalMins = resolvedTickets.reduce((sum, t) => {
        const created = new Date(t.created_at).getTime();
        const resolved = new Date(t.resolved_at!).getTime();
        return sum + Math.max(1, (resolved - created) / 60_000);
      }, 0);
      avgResolutionMins = Math.round((totalMins / resolvedTickets.length) * 10) / 10;
    }

    // Sentiment Index (0–100 weighted satisfaction score)
    const sentimentWeights: Record<Sentiment, number> = {
      Positive: 100,
      Neutral: 75,
      Frustrated: 35,
      Angry: 10,
    };
    const sentimentScore =
      allTickets.length > 0
        ? Math.round(
            allTickets.reduce(
              (sum, t) => sum + (sentimentWeights[t.sentiment] ?? 70),
              0
            ) / allTickets.length
          )
        : 100;

    // SLA Compliance %
    const nowMs = Date.now();
    let withinSlaCount = 0;
    for (const t of allTickets) {
      const deadlineMs = new Date(t.sla_deadline).getTime();
      if (t.resolved_at) {
        if (new Date(t.resolved_at).getTime() <= deadlineMs) {
          withinSlaCount++;
        }
      } else if (nowMs <= deadlineMs) {
        withinSlaCount++;
      }
    }
    const slaCompliancePct =
      allTickets.length > 0
        ? Math.round((withinSlaCount / allTickets.length) * 100)
        : 100;

    // Department workload breakdown by status group
    const departmentWorkload = DEPARTMENTS.map((dept) => {
      const deptTickets = allTickets.filter((t) => t.department === dept);
      return {
        department: dept,
        pending: deptTickets.filter((t) => t.status === 'Pending').length,
        active: deptTickets.filter(
          (t) => t.status === 'Assigned' || t.status === 'In Progress'
        ).length,
        resolved: deptTickets.filter(
          (t) => t.status === 'Resolved' || t.status === 'Verified'
        ).length,
        total: deptTickets.length,
      };
    });

    // D3 Operational Bottleneck Heatmap Aggregation (Ticket Influx & Response Times)
    const HEATMAP_TIME_BUCKETS = [
      '6h+',
      '2h-6h',
      '60m-2h',
      '30m-60m',
      '15m-30m',
      '0-15m',
    ] as const;

    const SLA_TARGET_MINS: Record<Priority, number> = {
      Urgent: 10,
      High: 20,
      Medium: 35,
      Low: 60,
    };

    const getTimeBucket = (createdMs: number): (typeof HEATMAP_TIME_BUCKETS)[number] => {
      const ageMins = Math.max(0, (nowMs - createdMs) / 60_000);
      if (ageMins < 15) return '0-15m';
      if (ageMins < 30) return '15m-30m';
      if (ageMins < 60) return '30m-60m';
      if (ageMins < 120) return '60m-2h';
      if (ageMins < 360) return '2h-6h';
      return '6h+';
    };

    const buildHeatmapCell = (
      department: Department,
      bucket: string,
      tickets: TicketRecord[]
    ) => {
      const ticketCount = tickets.length;
      if (ticketCount === 0) {
        return {
          department,
          bucket,
          ticket_count: 0,
          open_count: 0,
          escalated_count: 0,
          sla_breach_count: 0,
          avg_response_mins: 0,
          max_response_mins: 0,
          bottleneck_score: 0,
        };
      }

      let openCount = 0;
      let escalatedCount = 0;
      let slaBreachCount = 0;
      let totalResponseMins = 0;
      let maxResponseMins = 0;
      let totalSlaTarget = 0;

      for (const t of tickets) {
        const createdMs = new Date(t.created_at).getTime();
        const deadlineMs = new Date(t.sla_deadline).getTime();
        const isResolved = t.status === 'Resolved' || t.status === 'Verified';
        const endMs = t.resolved_at ? new Date(t.resolved_at).getTime() : nowMs;
        const responseMins = Number.isFinite(createdMs) && Number.isFinite(endMs)
          ? Math.max(1, (endMs - createdMs) / 60_000)
          : 1;

        totalResponseMins += responseMins;
        if (responseMins > maxResponseMins) {
          maxResponseMins = responseMins;
        }
        totalSlaTarget += SLA_TARGET_MINS[t.priority] ?? 30;

        if (!isResolved) {
          openCount++;
        }
        if (t.is_escalated) {
          escalatedCount++;
        }
        const breached = t.resolved_at
          ? new Date(t.resolved_at).getTime() > deadlineMs
          : nowMs > deadlineMs;
        if (breached) {
          slaBreachCount++;
        }
      }

      const avgResponseMins = Math.round((totalResponseMins / ticketCount) * 10) / 10;
      const roundedMaxMins = Math.round(maxResponseMins * 10) / 10;
      const avgSlaTarget = totalSlaTarget / ticketCount;
      const responseRatio = avgResponseMins / Math.max(1, avgSlaTarget);
      const responsePressure = Math.min(45, responseRatio * 30);
      const influxLoad = Math.min(25, ticketCount * 9);
      const backlogLoad = Math.min(
        30,
        openCount * 8 + slaBreachCount * 15 + escalatedCount * 10
      );
      const bottleneckScore = Math.round(
        Math.min(100, responsePressure + influxLoad + backlogLoad)
      );

      return {
        department,
        bucket,
        ticket_count: ticketCount,
        open_count: openCount,
        escalated_count: escalatedCount,
        sla_breach_count: slaBreachCount,
        avg_response_mins: avgResponseMins,
        max_response_mins: roundedMaxMins,
        bottleneck_score: bottleneckScore,
      };
    };

    const byTimeWindow = DEPARTMENTS.flatMap((dept) =>
      HEATMAP_TIME_BUCKETS.map((bucket) => {
        const cellTickets = allTickets.filter((t) => {
          if (t.department !== dept) return false;
          const createdMs = new Date(t.created_at).getTime();
          return getTimeBucket(Number.isFinite(createdMs) ? createdMs : nowMs) === bucket;
        });
        return buildHeatmapCell(dept, bucket, cellTickets);
      })
    );

    const byPriority = DEPARTMENTS.flatMap((dept) =>
      PRIORITIES.map((priority) => {
        const cellTickets = allTickets.filter(
          (t) => t.department === dept && t.priority === priority
        );
        return buildHeatmapCell(dept, priority, cellTickets);
      })
    );

    const departmentTotals = DEPARTMENTS.map((dept) => {
      const deptTickets = allTickets.filter((t) => t.department === dept);
      const cell = buildHeatmapCell(dept, 'ALL', deptTickets);
      return {
        department: dept,
        ticket_count: cell.ticket_count,
        open_count: cell.open_count,
        escalated_count: cell.escalated_count,
        sla_breach_count: cell.sla_breach_count,
        avg_response_mins: cell.avg_response_mins,
        max_response_mins: cell.max_response_mins,
        bottleneck_score: cell.bottleneck_score,
      };
    });

    const populatedDepts = departmentTotals.filter((d) => d.ticket_count > 0);
    const primaryBottleneck =
      populatedDepts.length > 0
        ? [...populatedDepts].sort(
            (a, b) =>
              b.bottleneck_score - a.bottleneck_score ||
              b.avg_response_mins - a.avg_response_mins
          )[0]
        : null;
    const slowestDept =
      populatedDepts.length > 0
        ? [...populatedDepts].sort(
            (a, b) => b.avg_response_mins - a.avg_response_mins
          )[0]
        : null;
    const highestInfluxDept =
      populatedDepts.length > 0
        ? [...populatedDepts].sort(
            (a, b) => b.ticket_count - a.ticket_count || b.open_count - a.open_count
          )[0]
        : null;

    const totalBreachedTickets = departmentTotals.reduce(
      (sum, d) => sum + d.sla_breach_count,
      0
    );

    const operationsHeatmap = {
      time_buckets: [...HEATMAP_TIME_BUCKETS],
      priority_buckets: [...PRIORITIES],
      by_time_window: byTimeWindow,
      by_priority: byPriority,
      department_totals: departmentTotals,
      bottleneck_summary: {
        primary_bottleneck_department: primaryBottleneck?.department ?? null,
        primary_bottleneck_score: primaryBottleneck?.bottleneck_score ?? 0,
        slowest_department: slowestDept?.department ?? null,
        slowest_avg_response_mins: slowestDept?.avg_response_mins ?? 0,
        highest_influx_department: highestInfluxDept?.department ?? null,
        highest_influx_count: highestInfluxDept?.ticket_count ?? 0,
        breached_ticket_count: totalBreachedTickets,
        max_cell_influx: Math.max(
          0,
          ...byTimeWindow.map((c) => c.ticket_count),
          ...byPriority.map((c) => c.ticket_count)
        ),
        max_cell_response_mins: Math.max(
          0,
          ...byTimeWindow.map((c) => c.avg_response_mins),
          ...byPriority.map((c) => c.avg_response_mins)
        ),
      },
    };

    // Sentiment distribution
    const sentimentDistribution = SENTIMENTS.map((sentiment) => ({
      sentiment,
      count: allTickets.filter((t) => t.sentiment === sentiment).length,
    }));

    const auditLogs = repo.listAuditLogs(25);

    const staffAccounts = repo.listStaff();

    res.json({
      kpis: {
        total_open_tickets: openTickets.length,
        urgent_count: urgentCount,
        active_escalations: escalatedFeed.filter(
          (t) => t.status !== 'Resolved' && t.status !== 'Verified'
        ).length,
        avg_resolution_mins: avgResolutionMins,
        guest_sentiment_score: sentimentScore,
        sla_compliance_pct: slaCompliancePct,
        total_tickets: allTickets.length,
      },
      department_workload: departmentWorkload,
      operations_heatmap: operationsHeatmap,
      sentiment_distribution: sentimentDistribution,
      escalation_feed: escalatedFeed,
      audit_logs: auditLogs,
      staff_accounts: staffAccounts,
    });
  });

  // POST /api/manager/escalations/:ticket_id/resolve — Admin (Duty Manager) ONLY
  router.post(
    '/manager/escalations/:ticket_id/resolve',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res: Response) => {
      const ticketId = parsePositiveInt(String(req.params.ticket_id || ''));
      if (!ticketId) {
        res.status(400).json({ error: 'Invalid ticket ID.' });
        return;
      }

      const existing = repo.getTicketById(ticketId);
      if (!existing) {
        res.status(404).json({ error: `Ticket #${ticketId} not found.` });
        return;
      }

      const resolutionNotes =
        typeof req.body?.resolution_notes === 'string'
          ? req.body.resolution_notes.trim().slice(0, 2000)
          : '';

      if (!resolutionNotes) {
        res.status(400).json({
          error: 'Manager resolution notes are required to resolve an escalation.',
        });
        return;
      }

      const managerName =
        typeof req.body?.manager_name === 'string' &&
        req.body.manager_name.trim().length > 0
          ? req.body.manager_name.trim().slice(0, 100)
          : 'Camille Deschamps (Duty Manager)';

      const notifyGuest = req.body?.notify_guest !== false;

      const updated = repo.updateTicketStatus({
        ticket_id: ticketId,
        status: 'Resolved',
        assigned_staff: existing.assigned_staff || managerName,
        is_escalated: false,
        escalation_reason: `Manager Resolved: ${resolutionNotes}`,
      });

      repo.addAuditLog({
        ticket_id: ticketId,
        action: 'Duty Manager Override Resolved',
        actor: managerName,
        details: `De-escalated & resolved Ticket #${ticketId} (Room ${existing.room_number}): ${resolutionNotes}`,
      });

      if (notifyGuest) {
        repo.addChatMessage({
          room_number: existing.room_number,
          sender: 'staff',
          content: `Personal note from ${managerName}: Regarding Ticket #${ticketId}, ${resolutionNotes} Please confirm in your request tracker once you are completely satisfied.`,
          linked_ticket_id: ticketId,
        });
      }

      res.json({ ticket: updated });
    }
  );

  // POST /api/manager/staff/:staff_id/reset-access — Admin resets staff shift password & revokes sessions
  router.post(
    '/manager/staff/:staff_id/reset-access',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res: Response) => {
      const staffId = parsePositiveInt(String(req.params.staff_id || ''));
      if (!staffId) {
        res.status(400).json({ error: 'Invalid staff ID.' });
        return;
      }

      const updated = repo.resetStaffPassword(staffId);
      if (!updated) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }

      repo.addAuditLog({
        ticket_id: null,
        action: 'Staff Access Reset',
        actor: req.authUser?.name || 'Duty Manager',
        details: `Reset shift login credentials and revoked active sessions for ${updated.name} (${updated.department}).`,
      });

      res.json({ staff: updated });
    }
  );

  return router;
}
