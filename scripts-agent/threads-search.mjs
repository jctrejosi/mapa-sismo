// Busca agujas en todos los hilos de Zed (solo lectura).
// Uso: node threads-search.mjs "dependenc|package.json|pnpm|npm install"
import { DatabaseSync } from 'node:sqlite';
import * as zlib from 'node:zlib';

const DB = '/home/gaia/.local/share/zed/threads/threads.db';
const db = new DatabaseSync(DB, { readOnly: true });
const pattern = process.argv[2] || 'depend';
const re = new RegExp(pattern, 'gi');

const rows = db.prepare('select id, summary, updated_at, data from threads order by updated_at desc').all();
for (const r of rows) {
  let json;
  try {
    const buf = Buffer.from(r.data);
    try {
      json = JSON.parse(zlib.zstdDecompressSync(buf).toString('utf8'));
    } catch {
      json = JSON.parse(zlib.zstdDecompressSync(buf.subarray(1)).toString('utf8'));
    }
  } catch {
    console.log(`${r.id.slice(0, 8)} ${r.summary} -> no decodificable`);
    continue;
  }
  const msgs = json.messages || [];
  const hits = [];
  msgs.forEach((m, i) => {
    const role = Object.keys(m)[0];
    const s = JSON.stringify(m);
    const found = s.match(re);
    if (found) hits.push({ i, role, n: found.length, snippet: s.slice(Math.max(0, s.search(re) - 90), s.search(re) + 130).replace(/\s+/g, ' ') });
  });
  if (!hits.length) continue;
  console.log(`\n### ${r.id.slice(0, 8)} "${r.summary}" (${msgs.length} msgs, upd ${r.updated_at})`);
  console.log(`    msgs con match: ${hits.length} | último en msg #${hits[hits.length - 1].i} (${hits[hits.length - 1].role})`);
  for (const h of hits.slice(-2)) console.log(`    #${h.i} ${h.role}: ${h.snippet.slice(0, 200)}`);
}
