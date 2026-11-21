// Diagnóstico de estado de la BD local (solo lectura).
// Uso: node db/scripts/inspect-state.mjs
import { Client } from 'pg';
import { readFileSync } from 'node:fs';

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    const m = env.match(/^DATABASE_URL=(.+)$/m);
    if (m) return m[1].trim();
  } catch {
    /* sin .env */
  }
  return 'postgresql://postgres:postgres@localhost:5435/monitor_sismico';
}

const client = new Client({ connectionString: databaseUrl() });
await client.connect();

const consultas = [
  ['sectores', 'SELECT ciudad, COUNT(*)::int n FROM sectores GROUP BY 1 ORDER BY 2 DESC'],
  [
    'necesidades',
    `SELECT s.ciudad, COUNT(*)::int n, COUNT(*) FILTER (WHERE n.estado='requiere')::int pendientes
     FROM necesidades n JOIN sectores s ON s.id = n.sector_id GROUP BY 1 ORDER BY 2 DESC`,
  ],
  ['ofrecimientos', 'SELECT ciudad, COUNT(*)::int n FROM ofrecimientos GROUP BY 1 ORDER BY 2 DESC'],
  ['reportes_danos', 'SELECT ciudad, COUNT(*)::int n FROM reportes_danos GROUP BY 1 ORDER BY 2 DESC'],
  ['puntos_apoyo', 'SELECT ciudad, COUNT(*)::int n FROM puntos_apoyo GROUP BY 1 ORDER BY 2 DESC'],
  ['centros_acopio', 'SELECT ciudad, COUNT(*)::int n FROM centros_acopio GROUP BY 1 ORDER BY 2 DESC'],
];

for (const [tabla, sql] of consultas) {
  try {
    const { rows } = await client.query(sql);
    console.log(`\n${tabla}:`);
    for (const r of rows) console.log('  ', JSON.stringify(r));
  } catch (e) {
    console.log(`\n${tabla}: error ${e.message}`);
  }
}

await client.end();
