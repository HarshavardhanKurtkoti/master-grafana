// Postgres is optional for local development. Production writes are acknowledged
// only after a committed transaction; row locks prevent overlapping deploys
// from overwriting one another's counters.
export async function openPersistence(connectionString, initialState) {
  if (!connectionString) return null;
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Invalid database protocol');
  // Require certificate verification rather than permissive sslmode=require.
  url.searchParams.delete('sslmode');
  url.searchParams.delete('ssl');
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: url.toString(), ssl: { rejectUnauthorized: true }, max: 2, connectionTimeoutMillis: 6000, idleTimeoutMillis: 10000, statement_timeout: 5000 });
  pool.on('error', () => console.error('Portfolio database idle connection failed'));
  await pool.query('CREATE TABLE IF NOT EXISTS portfolio_collector_state (id integer PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL)');
  await pool.query('INSERT INTO portfolio_collector_state (id,state) VALUES (1,$1::jsonb) ON CONFLICT DO NOTHING', [JSON.stringify(initialState)]);
  return {
    async read() {
      return (await pool.query('SELECT state FROM portfolio_collector_state WHERE id=1')).rows[0].state;
    },
    async update(transform) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT state FROM portfolio_collector_state WHERE id=1 FOR UPDATE');
        const next = transform(rows[0].state);
        await client.query('UPDATE portfolio_collector_state SET state=$1::jsonb WHERE id=1', [JSON.stringify(next)]);
        await client.query('COMMIT');
        return next;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}
