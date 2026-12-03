import pg from 'pg';

if (!process.env.NEON_URL) throw new Error('Set NEON_URL to the Step 08 connector URL.');
const db = new pg.Client({ connectionString: process.env.NEON_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", ['demo-stockroom']);
  await db.query("SELECT set_config('enable_indexscan', 'off', true)");
  const vector = `[1,${Array(1023).fill(0).join(',')}]`;
  const result = await db.query(`EXPLAIN (FORMAT JSON) SELECT document_id, line FROM policy_passages
    WHERE org_id = $1 ORDER BY embedding <=> $2::vector LIMIT 3`, ['demo-stockroom', vector]);
  const plan = result.rows[0]['QUERY PLAN'][0].Plan;
  function nodes(item) { return [item['Node Type'], ...(item.Plans ?? []).flatMap(nodes)]; }
  console.log(`Policy search plan: ${nodes(plan).join(' -> ')}`);
  await db.query('ROLLBACK');
} finally { await db.end(); }
