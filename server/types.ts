export const DEPARTMENTS = [
  'Housekeeping',
  'Maintenance',
  'Room Service',
  'Concierge',
  'Front Desk',
  'Security',
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const SENTIMENTS = ['Positive', 'Neutral', 'Frustrated', 'Angry'] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const TICKET_STATUSES = [
  'Pending',
  'Assigned',
  'In Progress',
  'Resolved',
  'Verified',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const ROOM_TYPES = ['Standard', 'Deluxe', 'Suite', 'Penthouse'] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export const CHAT_SENDERS = ['guest', 'ai', 'staff'] as const;
export type ChatSender = (typeof CHAT_SENDERS)[number];

export interface RoomRecord {
  id: number;
  room_number: string;
  floor: number;
  room_type: RoomType;
  guest_name: string;
  check_in: string;
  check_out: string;
  vip_status: boolean;
}

export interface TicketRecord {
  id: number;
  room_number: string;
  guest_name: string;
  raw_message: string;
  ai_summary: string;
  department: Department;
  priority: Priority;
  sentiment: Sentiment;
  status: TicketStatus;
  assigned_staff: string | null;
  is_escalated: boolean;
  escalation_reason: string | null;
  sla_deadline: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  vip_status?: boolean;
}

export interface ChatMessageRecord {
  id: number;
  room_number: string;
  sender: ChatSender;
  content: string;
  linked_ticket_id: number | null;
  timestamp: string;
}

export type AuthRole = 'guest' | 'staff' | 'admin';

export interface AuthUser {
  id: string;
  role: AuthRole;
  name: string;
  email?: string;
  cloud_uid?: string;
  room_number?: string;
  department?: Department;
  staff_id?: number;
  vip_status?: boolean;
}

export interface StaffMemberRecord {
  id: number;
  name: string;
  role: string;
  department: Department;
  is_on_duty: boolean;
  is_claimed?: boolean;
}

export interface AuditLogRecord {
  id: number;
  ticket_id: number | null;
  action: string;
  actor: string;
  details: string;
  timestamp: string;
}

export interface KnowledgeChunk {
  id: string;
  category: string;
  title: string;
  content: string;
  keywords: string[];
}

export interface TriageResult {
  is_actionable: boolean;
  department: Department;
  priority: Priority;
  sentiment: Sentiment;
  ai_summary: string;
  reply: string;
  recommended_upsell: string | null;
  rag_sources: string[];
}

export const SLA_MINUTES_BY_PRIORITY: Record<Priority, number> = {
  Urgent: 10,
  High: 20,
  Medium: 35,
  Low: 60,
};

export const VALID_STATUS_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  Pending: ['Assigned', 'In Progress', 'Resolved'],
  Assigned: ['In Progress', 'Resolved', 'Pending'],
  'In Progress': ['Resolved', 'Assigned'],
  Resolved: ['Verified', 'In Progress'],
  Verified: ['In Progress'],
};
