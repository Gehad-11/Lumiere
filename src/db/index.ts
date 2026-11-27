import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  // eslint-disable-next-line no-var
  var _postgresPool: Pool | undefined;
}

export function isCloudSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_USER &&
      process.env.SQL_PASSWORD &&
      process.env.SQL_DB_NAME
  );
}

function isExpectedIdleDisconnect(err: unknown): boolean {
  const errObj = err as { code?: string; message?: string } | null;
  const code = String(errObj?.code || '').toUpperCase();
  const message = String(errObj?.message || err || '').toLowerCase();
  return (
    code === '57P01' || // admin_shutdown (Cloud SQL scale-to-zero)
    code === '57P02' || // crash_shutdown
    code === '57P03' || // cannot_connect_now (waking from scale-to-zero)
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    message.includes('connection terminated unexpectedly') ||
    message.includes('terminating connection due to administrator command') ||
    message.includes('socket hang up')
  );
}

export async function withSqlRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (isExpectedIdleDisconnect(err)) {
      // Cloud SQL Developer edition scales to zero when idle; reconnect cleanly once
      await new Promise((resolve) => setTimeout(resolve, 350));
      return await operation();
    }
    throw err;
  }
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 20000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err) => {
      // pg.Pool automatically evicts the dead idle client and opens a fresh
      // connection on the next query. Only surface genuinely unexpected errors.
      if (isExpectedIdleDisconnect(err)) {
        console.log(
          '[CloudSQL] Idle pooled connection closed by server (scale-to-zero); pool will reconnect automatically.'
        );
        return;
      }
      console.error('[CloudSQL] Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
