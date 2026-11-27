import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Authenticated application users linked to Firebase Auth UID (or local role profiles)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('guest'), // 'guest' | 'staff' | 'admin'
  roomNumber: text('room_number'),
  department: text('department'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Hotel rooms & registered guest stays
export const rooms = pgTable('rooms', {
  id: serial('id').primaryKey(),
  roomNumber: text('room_number').notNull().unique(),
  floor: integer('floor').notNull(),
  roomType: text('room_type').notNull(), // Standard | Deluxe | Suite | Penthouse
  guestName: text('guest_name').notNull(),
  checkIn: text('check_in').notNull(),
  checkOut: text('check_out').notNull(),
  vipStatus: boolean('vip_status').notNull().default(false),
  userId: integer('user_id').references(() => users.id),
});

// Hotel department staff roster
export const staffMembers = pgTable('staff_members', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  department: text('department').notNull(),
  email: text('email'),
  isOnDuty: boolean('is_on_duty').notNull().default(true),
  userId: integer('user_id').references(() => users.id),
});

// Operational service tickets
export const tickets = pgTable('tickets', {
  id: serial('id').primaryKey(),
  roomNumber: text('room_number').notNull(),
  guestName: text('guest_name').notNull(),
  rawMessage: text('raw_message').notNull(),
  aiSummary: text('ai_summary').notNull(),
  department: text('department').notNull(),
  priority: text('priority').notNull(),
  sentiment: text('sentiment').notNull(),
  status: text('status').notNull().default('Pending'),
  assignedStaff: text('assigned_staff'),
  isEscalated: boolean('is_escalated').notNull().default(false),
  escalationReason: text('escalation_reason'),
  slaDeadline: text('sla_deadline').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'),
});

// Multi-turn Gemini AI Assistant conversations persisted per user in Cloud SQL
export const aiChatSessions = pgTable('ai_chat_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  title: text('title').notNull(),
  persona: text('persona').notNull().default('concierge'),
  model: text('model').notNull().default('gemini-4-hydrogen'),
  useSearch: boolean('use_search').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiChatMessages = pgTable('ai_chat_messages', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id')
    .references(() => aiChatSessions.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // 'user' | 'model'
  content: text('content').notNull(),
  modelUsed: text('model_used'),
  sourcesJson: text('sources_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  aiChatSessions: many(aiChatSessions),
  rooms: many(rooms),
  staffProfiles: many(staffMembers),
}));

export const aiChatSessionsRelations = relations(
  aiChatSessions,
  ({ one, many }) => ({
    owner: one(users, {
      fields: [aiChatSessions.userId],
      references: [users.id],
    }),
    messages: many(aiChatMessages),
  })
);

export const aiChatMessagesRelations = relations(aiChatMessages, ({ one }) => ({
  session: one(aiChatSessions, {
    fields: [aiChatMessages.sessionId],
    references: [aiChatSessions.id],
  }),
}));
