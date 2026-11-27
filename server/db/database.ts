import Database from 'better-sqlite3';
import path from 'path';
import type {
  AuditLogRecord,
  ChatMessageRecord,
  ChatSender,
  Department,
  Priority,
  RoomRecord,
  RoomType,
  Sentiment,
  StaffMemberRecord,
  TicketRecord,
  TicketStatus,
} from '../types.ts';

interface RoomRow {
  id: number;
  room_number: string;
  floor: number;
  room_type: RoomType;
  guest_name: string;
  check_in: string;
  check_out: string;
  vip_status: number;
}

interface TicketRow {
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
  is_escalated: number;
  escalation_reason: string | null;
  sla_deadline: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  vip_status?: number;
}

interface StaffRow {
  id: number;
  name: string;
  email?: string | null;
  role: string;
  department: Department;
  is_on_duty: number;
  password_hash?: string | null;
}

export interface GuestAccountRow {
  id: number;
  full_name: string;
  email: string;
  password_hash: string;
  room_number: string;
  created_at: string;
}

export interface AdminAccountRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface SessionRow {
  token_id: string;
  user_json: string;
  role: string;
  staff_id: number | null;
  expires_at: string;
  created_at: string;
}

export interface PushSubscriptionRow {
  id: number;
  staff_id: number | null;
  staff_name: string;
  department: Department | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: string;
  updated_at: string;
}

export function initDatabase(dbPath?: string): Database.Database {
  const targetPath =
    dbPath ||
    process.env.DATABASE_PATH ||
    path.resolve(process.cwd(), 'lumiere.db');
  const db = new Database(targetPath);

  if (targetPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT NOT NULL UNIQUE,
      floor INTEGER NOT NULL,
      room_type TEXT NOT NULL,
      guest_name TEXT NOT NULL,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      vip_status INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS staff_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      email TEXT,
      role TEXT NOT NULL,
      department TEXT NOT NULL,
      is_on_duty INTEGER NOT NULL DEFAULT 1,
      password_hash TEXT
    );

    CREATE TABLE IF NOT EXISTS guest_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      room_number TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (room_number) REFERENCES rooms(room_number)
    );

    CREATE TABLE IF NOT EXISTS auth_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_id TEXT PRIMARY KEY,
      user_json TEXT NOT NULL,
      role TEXT NOT NULL,
      staff_id INTEGER,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT NOT NULL,
      guest_name TEXT NOT NULL,
      raw_message TEXT NOT NULL,
      ai_summary TEXT NOT NULL,
      department TEXT NOT NULL,
      priority TEXT NOT NULL,
      sentiment TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      assigned_staff TEXT,
      is_escalated INTEGER NOT NULL DEFAULT 0,
      escalation_reason TEXT,
      sla_deadline TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (room_number) REFERENCES rooms(room_number)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT NOT NULL,
      sender TEXT NOT NULL,
      content TEXT NOT NULL,
      linked_ticket_id INTEGER,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (room_number) REFERENCES rooms(room_number),
      FOREIGN KEY (linked_ticket_id) REFERENCES tickets(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      details TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER,
      staff_name TEXT NOT NULL,
      department TEXT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_room ON tickets(room_number);
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_department ON tickets(department);
    CREATE INDEX IF NOT EXISTS idx_tickets_escalated ON tickets(is_escalated);
    CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages(room_number);
    CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_push_staff_name ON push_subscriptions(LOWER(staff_name));
    CREATE INDEX IF NOT EXISTS idx_push_department ON push_subscriptions(department);
  `);

  // Safe migration for pre-existing lumiere.db databases missing staff_members columns
  const staffCols = db
    .prepare("PRAGMA table_info('staff_members')")
    .all() as Array<{ name: string }>;
  if (!staffCols.some((c) => c.name === 'password_hash')) {
    db.exec('ALTER TABLE staff_members ADD COLUMN password_hash TEXT');
  }
  if (!staffCols.some((c) => c.name === 'email')) {
    db.exec('ALTER TABLE staff_members ADD COLUMN email TEXT');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_email ON staff_members(email) WHERE email IS NOT NULL'
  );

  return db;
}

function mapRoom(row: RoomRow): RoomRecord {
  return {
    ...row,
    vip_status: Boolean(row.vip_status),
  };
}

function mapTicket(row: TicketRow): TicketRecord {
  return {
    ...row,
    is_escalated: Boolean(row.is_escalated),
    vip_status: row.vip_status !== undefined ? Boolean(row.vip_status) : undefined,
  };
}

function mapStaff(row: StaffRow): StaffMemberRecord {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    department: row.department,
    is_on_duty: Boolean(row.is_on_duty),
    is_claimed: Boolean(row.password_hash),
  };
}

export class HotelRepository {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  getDb(): Database.Database {
    return this.db;
  }

  listRooms(): RoomRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM rooms ORDER BY CAST(room_number AS INTEGER) ASC')
      .all() as RoomRow[];
    return rows.map(mapRoom);
  }

  getRoomByNumber(roomNumber: string): RoomRecord | null {
    const row = this.db
      .prepare('SELECT * FROM rooms WHERE room_number = ?')
      .get(roomNumber) as RoomRow | undefined;
    return row ? mapRoom(row) : null;
  }

  listStaff(department?: Department): StaffMemberRecord[] {
    if (department) {
      const rows = this.db
        .prepare(
          'SELECT * FROM staff_members WHERE department = ? ORDER BY is_on_duty DESC, name ASC'
        )
        .all(department) as StaffRow[];
      return rows.map(mapStaff);
    }
    const rows = this.db
      .prepare('SELECT * FROM staff_members ORDER BY department ASC, name ASC')
      .all() as StaffRow[];
    return rows.map(mapStaff);
  }

  getChatHistory(roomNumber: string, limit = 80): ChatMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_messages
         WHERE room_number = ?
         ORDER BY timestamp ASC, id ASC
         LIMIT ?`
      )
      .all(roomNumber, limit) as ChatMessageRecord[];
    return rows;
  }

  addChatMessage(params: {
    room_number: string;
    sender: ChatSender;
    content: string;
    linked_ticket_id?: number | null;
    timestamp?: string;
  }): ChatMessageRecord {
    const ts = params.timestamp || new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO chat_messages (room_number, sender, content, linked_ticket_id, timestamp)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        params.room_number,
        params.sender,
        params.content,
        params.linked_ticket_id ?? null,
        ts
      );
    const created = this.db
      .prepare('SELECT * FROM chat_messages WHERE id = ?')
      .get(info.lastInsertRowid) as ChatMessageRecord;
    return created;
  }

  getTicketsByRoom(roomNumber: string): TicketRecord[] {
    const rows = this.db
      .prepare(
        `SELECT t.*, r.vip_status
         FROM tickets t
         LEFT JOIN rooms r ON r.room_number = t.room_number
         WHERE t.room_number = ?
         ORDER BY t.created_at DESC, t.id DESC`
      )
      .all(roomNumber) as TicketRow[];
    return rows.map(mapTicket);
  }

  getTicketById(id: number): TicketRecord | null {
    const row = this.db
      .prepare(
        `SELECT t.*, r.vip_status
         FROM tickets t
         LEFT JOIN rooms r ON r.room_number = t.room_number
         WHERE t.id = ?`
      )
      .get(id) as TicketRow | undefined;
    return row ? mapTicket(row) : null;
  }

  listTickets(filters?: {
    department?: Department;
    priority?: Priority;
    status?: TicketStatus;
    search?: string;
  }): TicketRecord[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters?.department) {
      conditions.push('t.department = ?');
      params.push(filters.department);
    }
    if (filters?.priority) {
      conditions.push('t.priority = ?');
      params.push(filters.priority);
    }
    if (filters?.status) {
      conditions.push('t.status = ?');
      params.push(filters.status);
    }
    if (filters?.search && filters.search.trim().length > 0) {
      const term = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        '(LOWER(t.room_number) LIKE ? OR LOWER(t.guest_name) LIKE ? OR LOWER(t.ai_summary) LIKE ? OR LOWER(t.raw_message) LIKE ?)'
      );
      params.push(term, term, term, term);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const sql = `
      SELECT t.*, r.vip_status
      FROM tickets t
      LEFT JOIN rooms r ON r.room_number = t.room_number
      ${whereClause}
      ORDER BY
        CASE t.status
          WHEN 'Verified' THEN 4
          WHEN 'Resolved' THEN 3
          ELSE 1
        END ASC,
        t.is_escalated DESC,
        CASE t.priority
          WHEN 'Urgent' THEN 1
          WHEN 'High' THEN 2
          WHEN 'Medium' THEN 3
          WHEN 'Low' THEN 4
          ELSE 5
        END ASC,
        t.created_at DESC
    `;

    const rows = this.db.prepare(sql).all(...params) as TicketRow[];
    return rows.map(mapTicket);
  }

  createTicket(params: {
    room_number: string;
    guest_name: string;
    raw_message: string;
    ai_summary: string;
    department: Department;
    priority: Priority;
    sentiment: Sentiment;
    status?: TicketStatus;
    assigned_staff?: string | null;
    is_escalated: boolean;
    escalation_reason?: string | null;
    sla_deadline: string;
    created_at?: string;
  }): TicketRecord {
    const now = params.created_at || new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO tickets (
          room_number, guest_name, raw_message, ai_summary,
          department, priority, sentiment, status, assigned_staff,
          is_escalated, escalation_reason, sla_deadline,
          created_at, updated_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.room_number,
        params.guest_name,
        params.raw_message,
        params.ai_summary,
        params.department,
        params.priority,
        params.sentiment,
        params.status || 'Pending',
        params.assigned_staff ?? null,
        params.is_escalated ? 1 : 0,
        params.escalation_reason ?? null,
        params.sla_deadline,
        now,
        now,
        null
      );

    return this.getTicketById(Number(info.lastInsertRowid))!;
  }

  updateTicketStatus(params: {
    ticket_id: number;
    status: TicketStatus;
    assigned_staff?: string | null;
    is_escalated?: boolean;
    escalation_reason?: string | null;
  }): TicketRecord | null {
    const existing = this.getTicketById(params.ticket_id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const assignedStaff =
      params.assigned_staff !== undefined
        ? params.assigned_staff
        : existing.assigned_staff;
    const isEscalated =
      params.is_escalated !== undefined
        ? params.is_escalated
        : existing.is_escalated;
    const escalationReason =
      params.escalation_reason !== undefined
        ? params.escalation_reason
        : existing.escalation_reason;

    let resolvedAt = existing.resolved_at;
    if (params.status === 'Resolved' && !resolvedAt) {
      resolvedAt = now;
    } else if (
      params.status === 'Pending' ||
      params.status === 'Assigned' ||
      params.status === 'In Progress'
    ) {
      resolvedAt = null;
    }

    this.db
      .prepare(
        `UPDATE tickets
         SET status = ?, assigned_staff = ?, is_escalated = ?,
             escalation_reason = ?, updated_at = ?, resolved_at = ?
         WHERE id = ?`
      )
      .run(
        params.status,
        assignedStaff,
        isEscalated ? 1 : 0,
        escalationReason,
        now,
        resolvedAt,
        params.ticket_id
      );

    return this.getTicketById(params.ticket_id);
  }

  addAuditLog(params: {
    ticket_id?: number | null;
    action: string;
    actor: string;
    details: string;
    timestamp?: string;
  }): AuditLogRecord {
    const ts = params.timestamp || new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO audit_logs (ticket_id, action, actor, details, timestamp)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        params.ticket_id ?? null,
        params.action,
        params.actor,
        params.details,
        ts
      );
    return this.db
      .prepare('SELECT * FROM audit_logs WHERE id = ?')
      .get(info.lastInsertRowid) as AuditLogRecord;
  }

  listAuditLogs(limit = 40): AuditLogRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM audit_logs ORDER BY timestamp DESC, id DESC LIMIT ?'
      )
      .all(limit) as AuditLogRecord[];
  }

  findOpenSlaBreachedTickets(nowIso: string): TicketRecord[] {
    const rows = this.db
      .prepare(
        `SELECT t.*, r.vip_status
         FROM tickets t
         LEFT JOIN rooms r ON r.room_number = t.room_number
         WHERE t.status IN ('Pending', 'Assigned', 'In Progress')
           AND t.is_escalated = 0
           AND t.sla_deadline < ?`
      )
      .all(nowIso) as TicketRow[];
    return rows.map(mapTicket);
  }

  getAdminAccount(): AdminAccountRow | null {
    const row = this.db
      .prepare("SELECT * FROM auth_accounts WHERE role = 'admin' LIMIT 1")
      .get() as AdminAccountRow | undefined;
    return row ?? null;
  }

  createAdminAccountOnce(params: {
    name: string;
    email: string;
    password_hash: string;
  }): AdminAccountRow | null {
    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare("SELECT id FROM auth_accounts WHERE role = 'admin' LIMIT 1")
        .get();
      if (existing) return null;

      const now = new Date().toISOString();
      const info = this.db
        .prepare(
          `INSERT INTO auth_accounts (role, name, email, password_hash, created_at)
           VALUES ('admin', ?, ?, ?, ?)`
        )
        .run(params.name, params.email, params.password_hash, now);

      return this.db
        .prepare('SELECT * FROM auth_accounts WHERE id = ?')
        .get(info.lastInsertRowid) as AdminAccountRow;
    });
    return tx();
  }

  getStaffAuthById(
    staffId: number
  ): (StaffMemberRecord & { password_hash: string | null }) | null {
    const row = this.db
      .prepare('SELECT * FROM staff_members WHERE id = ?')
      .get(staffId) as StaffRow | undefined;
    if (!row) return null;
    return {
      ...mapStaff(row),
      password_hash: row.password_hash ?? null,
    };
  }

  claimStaffPasswordOnce(
    staffId: number,
    passwordHash: string
  ): StaffMemberRecord | null {
    const info = this.db
      .prepare(
        `UPDATE staff_members
         SET password_hash = ?
         WHERE id = ? AND password_hash IS NULL`
      )
      .run(passwordHash, staffId);
    if (info.changes === 0) return null;
    const row = this.db
      .prepare('SELECT * FROM staff_members WHERE id = ?')
      .get(staffId) as StaffRow | undefined;
    return row ? mapStaff(row) : null;
  }

  resetStaffPassword(staffId: number): StaffMemberRecord | null {
    const info = this.db
      .prepare('UPDATE staff_members SET password_hash = NULL WHERE id = ?')
      .run(staffId);
    if (info.changes === 0) return null;
    this.db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(staffId);
    const row = this.db
      .prepare('SELECT * FROM staff_members WHERE id = ?')
      .get(staffId) as StaffRow | undefined;
    return row ? mapStaff(row) : null;
  }

  allocateGuestRoom(params: {
    guest_name: string;
    room_type: RoomType;
  }): RoomRecord {
    const existingRows = this.db
      .prepare('SELECT room_number FROM rooms')
      .all() as Array<{ room_number: string }>;
    const existingSet = new Set(existingRows.map((r) => r.room_number));

    let nextNum = 601;
    while (existingSet.has(String(nextNum))) {
      nextNum += 1;
    }
    const roomNumber = String(nextNum);
    const floor = Math.floor(nextNum / 100);
    const now = new Date();
    const checkIn = now.toISOString().slice(0, 10);
    const checkOutDate = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const checkOut = checkOutDate.toISOString().slice(0, 10);
    const vipStatus =
      params.room_type === 'Suite' || params.room_type === 'Penthouse' ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO rooms (room_number, floor, room_type, guest_name, check_in, check_out, vip_status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        roomNumber,
        floor,
        params.room_type,
        params.guest_name,
        checkIn,
        checkOut,
        vipStatus
      );

    this.addChatMessage({
      room_number: roomNumber,
      sender: 'ai',
      content: `Welcome to Lumière Hotel & Suites, ${params.guest_name}. Your ${params.room_type} #${roomNumber} is ready. I am your personal 24/7 AI Concierge—please let me know how we may make your stay effortless.`,
    });

    return this.getRoomByNumber(roomNumber)!;
  }

  getGuestAccountByEmail(email: string): GuestAccountRow | null {
    const row = this.db
      .prepare('SELECT * FROM guest_accounts WHERE LOWER(email) = LOWER(?) LIMIT 1')
      .get(email.trim()) as GuestAccountRow | undefined;
    return row ?? null;
  }

  registerGuestAccount(params: {
    full_name: string;
    email: string;
    password_hash: string;
    room_type: RoomType;
  }): { account: GuestAccountRow; room: RoomRecord } | null {
    const normalizedEmail = params.email.trim().toLowerCase();
    const tx = this.db.transaction(() => {
      const existing = this.getGuestAccountByEmail(normalizedEmail);
      if (existing) return null;

      const room = this.allocateGuestRoom({
        guest_name: params.full_name,
        room_type: params.room_type,
      });

      const now = new Date().toISOString();
      const info = this.db
        .prepare(
          `INSERT INTO guest_accounts (full_name, email, password_hash, room_number, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          params.full_name,
          normalizedEmail,
          params.password_hash,
          room.room_number,
          now
        );

      const account = this.db
        .prepare('SELECT * FROM guest_accounts WHERE id = ?')
        .get(info.lastInsertRowid) as GuestAccountRow;

      return { account, room };
    });

    return tx();
  }

  getStaffAuthByEmail(
    email: string
  ): (StaffMemberRecord & { email: string | null; password_hash: string | null }) | null {
    const row = this.db
      .prepare('SELECT * FROM staff_members WHERE LOWER(email) = LOWER(?) LIMIT 1')
      .get(email.trim()) as StaffRow | undefined;
    if (!row) return null;
    return {
      ...mapStaff(row),
      email: row.email ?? null,
      password_hash: row.password_hash ?? null,
    };
  }

  registerStaffMember(params: {
    name: string;
    email: string;
    role: string;
    department: Department;
    password_hash: string;
  }): StaffMemberRecord | null {
    const normalizedEmail = params.email.trim().toLowerCase();
    const tx = this.db.transaction(() => {
      const existingByEmail = this.getStaffAuthByEmail(normalizedEmail);
      if (existingByEmail) return null;

      const existingByName = this.db
        .prepare('SELECT id FROM staff_members WHERE LOWER(name) = LOWER(?) LIMIT 1')
        .get(params.name.trim());
      if (existingByName) return null;

      const info = this.db
        .prepare(
          `INSERT INTO staff_members (name, email, role, department, is_on_duty, password_hash)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(
          params.name.trim(),
          normalizedEmail,
          params.role.trim(),
          params.department,
          params.password_hash
        );

      const row = this.db
        .prepare('SELECT * FROM staff_members WHERE id = ?')
        .get(info.lastInsertRowid) as StaffRow;
      return mapStaff(row);
    });

    return tx();
  }

  createSession(params: {
    token_id: string;
    user_json: string;
    role: string;
    staff_id: number | null;
    expires_at: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (token_id, user_json, role, staff_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.token_id,
        params.user_json,
        params.role,
        params.staff_id,
        params.expires_at,
        now
      );
  }

  getValidSession(tokenId: string): SessionRow | null {
    const now = new Date().toISOString();
    const row = this.db
      .prepare(
        'SELECT * FROM sessions WHERE token_id = ? AND expires_at > ?'
      )
      .get(tokenId, now) as SessionRow | undefined;
    return row ?? null;
  }

  revokeSession(tokenId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_id = ?').run(tokenId);
  }

  getAppSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setAppSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, now);
  }

  upsertPushSubscription(params: {
    staff_id: number | null;
    staff_name: string;
    department: Department | null;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent?: string | null;
  }): PushSubscriptionRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (
          staff_id, staff_name, department, endpoint, p256dh, auth, user_agent, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET
          staff_id = excluded.staff_id,
          staff_name = excluded.staff_name,
          department = excluded.department,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          user_agent = excluded.user_agent,
          updated_at = excluded.updated_at`
      )
      .run(
        params.staff_id,
        params.staff_name,
        params.department,
        params.endpoint,
        params.p256dh,
        params.auth,
        params.user_agent ?? null,
        now,
        now
      );

    return this.db
      .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
      .get(params.endpoint) as PushSubscriptionRow;
  }

  deletePushSubscriptionForStaff(endpoint: string, staffName: string): number {
    const info = this.db
      .prepare(
        'DELETE FROM push_subscriptions WHERE endpoint = ? AND LOWER(staff_name) = LOWER(?)'
      )
      .run(endpoint, staffName);
    return info.changes;
  }

  deletePushSubscriptionByEndpoint(endpoint: string): void {
    this.db
      .prepare('DELETE FROM push_subscriptions WHERE endpoint = ?')
      .run(endpoint);
  }

  listPushSubscriptionsForStaffName(staffName: string): PushSubscriptionRow[] {
    return this.db
      .prepare(
        'SELECT * FROM push_subscriptions WHERE LOWER(staff_name) = LOWER(?) ORDER BY updated_at DESC'
      )
      .all(staffName) as PushSubscriptionRow[];
  }

  listPushSubscriptionsForDepartment(department: Department): PushSubscriptionRow[] {
    return this.db
      .prepare(
        'SELECT * FROM push_subscriptions WHERE department = ? ORDER BY updated_at DESC'
      )
      .all(department) as PushSubscriptionRow[];
  }
}
