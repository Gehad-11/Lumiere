export type Department =
  | 'Housekeeping'
  | 'Maintenance'
  | 'Room Service'
  | 'Concierge'
  | 'Front Desk'
  | 'Security';

export type Priority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type Sentiment = 'Positive' | 'Neutral' | 'Frustrated' | 'Angry';
export type TicketStatus =
  | 'Pending'
  | 'Assigned'
  | 'In Progress'
  | 'Resolved'
  | 'Verified';

export const DEPARTMENTS: Department[] = [
  'Housekeeping',
  'Maintenance',
  'Room Service',
  'Concierge',
  'Front Desk',
  'Security',
];

export const PRIORITIES: Priority[] = ['Urgent', 'High', 'Medium', 'Low'];

export const TICKET_STATUSES: TicketStatus[] = [
  'Pending',
  'Assigned',
  'In Progress',
  'Resolved',
  'Verified',
];

export interface Room {
  id: number;
  room_number: string;
  floor: number;
  room_type: 'Standard' | 'Deluxe' | 'Suite' | 'Penthouse';
  guest_name: string;
  check_in: string;
  check_out: string;
  vip_status: boolean;
}

export interface Ticket {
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

export interface ChatMessage {
  id: number;
  room_number: string;
  sender: 'guest' | 'ai' | 'staff';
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

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface AiChatSessionSummary {
  id: number;
  title: string;
  persona: string;
  model: string;
  useSearch: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatMessageItem {
  id: number | string;
  role: 'user' | 'model';
  content: string;
  modelUsed?: string | null;
  sources?: GroundingSource[];
  createdAt: string;
}

export interface AuthStatusResponse {
  admin_configured: boolean;
  admin_env_override: boolean;
  staff_roster: Array<{
    id: number;
    name: string;
    role: string;
    department: Department;
    is_claimed: boolean;
  }>;
  room_directory: Array<{
    room_number: string;
    room_type: 'Standard' | 'Deluxe' | 'Suite' | 'Penthouse';
    floor: number;
  }>;
}

export interface StaffMember {
  id: number;
  name: string;
  role: string;
  department: Department;
  is_on_duty: boolean;
  is_claimed?: boolean;
}

export interface AuditLog {
  id: number;
  ticket_id: number | null;
  action: string;
  actor: string;
  details: string;
  timestamp: string;
}

export interface GuestPortalResponse {
  room: Room;
  chat_history: ChatMessage[];
  tickets: Ticket[];
}

export type HeatmapTimeBucket =
  | '6h+'
  | '2h-6h'
  | '60m-2h'
  | '30m-60m'
  | '15m-30m'
  | '0-15m';

export interface HeatmapCell {
  department: Department;
  bucket: string;
  ticket_count: number;
  open_count: number;
  escalated_count: number;
  sla_breach_count: number;
  avg_response_mins: number;
  max_response_mins: number;
  bottleneck_score: number;
}

export interface DepartmentHeatmapSummaryRow {
  department: Department;
  ticket_count: number;
  open_count: number;
  escalated_count: number;
  sla_breach_count: number;
  avg_response_mins: number;
  max_response_mins: number;
  bottleneck_score: number;
}

export interface OperationsHeatmapData {
  time_buckets: HeatmapTimeBucket[];
  priority_buckets: Priority[];
  by_time_window: HeatmapCell[];
  by_priority: HeatmapCell[];
  department_totals: DepartmentHeatmapSummaryRow[];
  bottleneck_summary: {
    primary_bottleneck_department: Department | null;
    primary_bottleneck_score: number;
    slowest_department: Department | null;
    slowest_avg_response_mins: number;
    highest_influx_department: Department | null;
    highest_influx_count: number;
    breached_ticket_count: number;
    max_cell_influx: number;
    max_cell_response_mins: number;
  };
}

export interface ManagerOverviewResponse {
  kpis: {
    total_open_tickets: number;
    urgent_count: number;
    active_escalations: number;
    avg_resolution_mins: number;
    guest_sentiment_score: number;
    sla_compliance_pct: number;
    total_tickets: number;
  };
  department_workload: Array<{
    department: Department;
    pending: number;
    active: number;
    resolved: number;
    total: number;
  }>;
  operations_heatmap: OperationsHeatmapData;
  sentiment_distribution: Array<{
    sentiment: Sentiment;
    count: number;
  }>;
  escalation_feed: Ticket[];
  audit_logs: AuditLog[];
  staff_accounts?: StaffMember[];
}
