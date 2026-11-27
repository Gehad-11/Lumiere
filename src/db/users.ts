import { asc, desc, eq } from 'drizzle-orm';
import { db, isCloudSqlConfigured, withSqlRetry } from './index.ts';
import { aiChatMessages, aiChatSessions, users } from './schema.ts';

export interface CloudUserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
  roomNumber: string | null;
  department: string | null;
}

export async function getOrCreateCloudUser(input: {
  uid: string;
  email: string;
  displayName: string;
  role?: 'guest' | 'staff' | 'admin';
  roomNumber?: string | null;
  department?: string | null;
}): Promise<CloudUserProfile> {
  try {
    return await withSqlRetry(async () => {
      const existing = await db
        .select()
        .from(users)
        .where(eq(users.uid, input.uid))
        .limit(1);

      if (existing.length > 0) {
        const current = existing[0];
        const nextRole = input.role ?? current.role;
        const nextRoom =
          input.roomNumber !== undefined ? input.roomNumber : current.roomNumber;
        const nextDept =
          input.department !== undefined ? input.department : current.department;

        const updated = await db
          .update(users)
          .set({
            email: input.email,
            displayName: input.displayName || current.displayName,
            role: nextRole,
            roomNumber: nextRoom,
            department: nextDept,
          })
          .where(eq(users.uid, input.uid))
          .returning();
        return updated[0];
      }

      const result = await db
        .insert(users)
        .values({
          uid: input.uid,
          email: input.email,
          displayName: input.displayName || input.email.split('@')[0] || 'Guest',
          role: input.role || 'guest',
          roomNumber: input.roomNumber ?? null,
          department: input.department ?? null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: input.email,
            displayName: input.displayName || input.email.split('@')[0] || 'Guest',
          },
        })
        .returning();

      return result[0];
    });
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to synchronize user profile right now.', {
      cause: error,
    });
  }
}

export async function listUserAiSessions(uid: string) {
  if (!isCloudSqlConfigured()) return [];
  try {
    return await withSqlRetry(() =>
      db
        .select({
          id: aiChatSessions.id,
          title: aiChatSessions.title,
          persona: aiChatSessions.persona,
          model: aiChatSessions.model,
          useSearch: aiChatSessions.useSearch,
          createdAt: aiChatSessions.createdAt,
          updatedAt: aiChatSessions.updatedAt,
        })
        .from(aiChatSessions)
        .innerJoin(users, eq(aiChatSessions.userId, users.id))
        .where(eq(users.uid, uid))
        .orderBy(desc(aiChatSessions.updatedAt))
        .limit(20)
    );
  } catch (error) {
    console.error('Failed to list AI sessions:', error);
    throw new Error('Unable to load conversation history.', { cause: error });
  }
}

export async function getAiSessionWithMessages(uid: string, sessionId: number) {
  if (!isCloudSqlConfigured()) return null;
  try {
    return await withSqlRetry(async () => {
      const found = await db
        .select({
          id: aiChatSessions.id,
          title: aiChatSessions.title,
          persona: aiChatSessions.persona,
          model: aiChatSessions.model,
          useSearch: aiChatSessions.useSearch,
          ownerUid: users.uid,
        })
        .from(aiChatSessions)
        .innerJoin(users, eq(aiChatSessions.userId, users.id))
        .where(eq(aiChatSessions.id, sessionId))
        .limit(1);

      if (found.length === 0 || found[0].ownerUid !== uid) {
        return null;
      }

      const messages = await db
        .select()
        .from(aiChatMessages)
        .where(eq(aiChatMessages.sessionId, sessionId))
        .orderBy(asc(aiChatMessages.id));

      return {
        session: found[0],
        messages: messages.map((m) => ({
          id: m.id,
          role: m.role as 'user' | 'model',
          content: m.content,
          modelUsed: m.modelUsed,
          sources: m.sourcesJson
            ? (JSON.parse(m.sourcesJson) as Array<{ title: string; uri: string }>)
            : [],
          createdAt: m.createdAt.toISOString(),
        })),
      };
    });
  } catch (error) {
    console.error('Failed to load AI session messages:', error);
    throw new Error('Unable to load conversation messages.', { cause: error });
  }
}

export async function createOrGetAiSession(input: {
  userId: number;
  sessionId?: number;
  title: string;
  persona: string;
  model: string;
  useSearch: boolean;
}) {
  try {
    return await withSqlRetry(async () => {
      if (input.sessionId) {
        const existing = await db
          .select()
          .from(aiChatSessions)
          .where(eq(aiChatSessions.id, input.sessionId))
          .limit(1);
        if (existing.length > 0 && existing[0].userId === input.userId) {
          const updated = await db
            .update(aiChatSessions)
            .set({
              persona: input.persona,
              model: input.model,
              useSearch: input.useSearch,
              updatedAt: new Date(),
            })
            .where(eq(aiChatSessions.id, existing[0].id))
            .returning();
          return updated[0];
        }
      }

      const inserted = await db
        .insert(aiChatSessions)
        .values({
          userId: input.userId,
          title: input.title.slice(0, 80),
          persona: input.persona,
          model: input.model,
          useSearch: input.useSearch,
        })
        .returning();
      return inserted[0];
    });
  } catch (error) {
    console.error('Failed to create/update AI session:', error);
    throw new Error('Unable to save conversation session.', { cause: error });
  }
}

export async function appendAiChatMessage(input: {
  sessionId: number;
  role: 'user' | 'model';
  content: string;
  modelUsed?: string;
  sources?: Array<{ title: string; uri: string }>;
}) {
  try {
    return await withSqlRetry(async () => {
      const inserted = await db
        .insert(aiChatMessages)
        .values({
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          modelUsed: input.modelUsed ?? null,
          sourcesJson:
            input.sources && input.sources.length > 0
              ? JSON.stringify(input.sources)
              : null,
        })
        .returning();
      return inserted[0];
    });
  } catch (error) {
    console.error('Failed to persist AI chat message:', error);
    throw new Error('Unable to save message.', { cause: error });
  }
}
