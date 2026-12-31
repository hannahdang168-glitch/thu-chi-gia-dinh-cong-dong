import pg from 'pg';

// Lazy pool: importing this module (e.g. during `next build`) must not
// require DATABASE_URL or open a connection.
//
// Target: Supabase Postgres via the TRANSACTION pooler connection string
// (port 6543) on Vercel serverless. Pooler constraints respected here:
// - small pool per function instance (max: 5): the transaction pooler
//   multiplexes these, and parallel state queries no longer queue serially
//   behind one connection (that made every load take seconds)
// - SSL required for remote hosts
// - no named prepared statements anywhere (pg only uses them when a query
//   `name` is set; we never set one) — transaction pooling forbids them
// - plain BEGIN/COMMIT transactions are fine within a single checkout
let pool;
export function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL chưa được cấu hình');
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)
        ? false
        : { rejectUnauthorized: false },
      max: Number(process.env.DB_POOL_MAX || 5),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return pool;
}
export const query = (text, params) => db().query(text, params);
export async function withTx(fn) {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
