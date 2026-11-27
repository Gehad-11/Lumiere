import type { HotelRepository } from '../db/database.ts';
import {
  SLA_MINUTES_BY_PRIORITY,
  type Priority,
  type Sentiment,
  type TicketRecord,
} from '../types.ts';

export interface EscalationDecision {
  is_escalated: boolean;
  escalation_reason: string | null;
}

export function evaluateAutoEscalation(params: {
  priority: Priority;
  sentiment: Sentiment;
  vip_status: boolean;
}): EscalationDecision {
  const reasons: string[] = [];

  if (params.priority === 'Urgent') {
    reasons.push('Urgent priority issue requiring immediate leadership oversight');
  }
  if (params.sentiment === 'Angry') {
    reasons.push('Guest sentiment classified as Angry');
  } else if (params.sentiment === 'Frustrated') {
    reasons.push('Guest sentiment classified as Frustrated');
  }
  if (params.vip_status && params.priority === 'High') {
    reasons.push('High-priority request from VIP Suite/Penthouse guest');
  }

  if (reasons.length === 0) {
    return { is_escalated: false, escalation_reason: null };
  }

  return {
    is_escalated: true,
    escalation_reason: reasons.join('; '),
  };
}

export function computeSlaDeadline(
  priority: Priority,
  fromDate: Date = new Date()
): string {
  const mins = SLA_MINUTES_BY_PRIORITY[priority] ?? 30;
  return new Date(fromDate.getTime() + mins * 60_000).toISOString();
}

export function runSlaMonitorSweep(repo: HotelRepository): TicketRecord[] {
  const nowIso = new Date().toISOString();
  const breached = repo.findOpenSlaBreachedTickets(nowIso);
  const escalated: TicketRecord[] = [];

  for (const ticket of breached) {
    const updated = repo.updateTicketStatus({
      ticket_id: ticket.id,
      status: ticket.status,
      is_escalated: true,
      escalation_reason: `SLA deadline exceeded (${ticket.department}, ${ticket.priority} priority)`,
    });
    if (updated) {
      repo.addAuditLog({
        ticket_id: updated.id,
        action: 'SLA Breach Escalation',
        actor: 'Lumière SLA Monitor',
        details: `Ticket #${updated.id} (Room ${updated.room_number}) breached its SLA target and was auto-escalated to the Duty Manager.`,
      });
      escalated.push(updated);
    }
  }

  return escalated;
}
