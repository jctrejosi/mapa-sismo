// Monitor en vivo (solo lectura) de un hilo de Zed.
// Uso: node monitor-thread.mjs <id|substr> [segundos] [intervalo_ms]
// Imprime únicamente los turnos nuevos que aparecen en threads.db.
import { DatabaseSync } from 'node:sqlite';
import * as zlib from 'node:zlib';

const DB = '/home/gaia/.local/share/zed/threads/threads.db';
const key = process.argv[2] || 'offline';
const seconds = Number(process.argv[3] || 60);
const interval = Number(process.argv[4] || 4000);

function load(key) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const rows = db.prepare('select id, summary, updated_at, data from threads').all();
    let t = rows.find((r) => r.id === key) || rows.find((r) => r.id.startsWith(key));
    if (!t) {
      const bySummary = rows.filter((r) => (r.summary || '').toLowerCase() === key.toLowerCase());
      t = bySummary[0];
    }
    if (!t) return null;
    const buf = Buffer.from(t.data);
    let json;
    try {
      json = JSON.parse(zlib.zstdDecompressSync(buf).toString('utf8'));
    } catch {
      json = JSON.parse(zlib.zstdDecompressSync(buf.subarray(1)).toString('utf8'));
    }
    return { ...t, json };
  } finally {
    db.close();
  }
}

function summarize(m) {
  const role = Object.keys(m)[0];
  const body = m[role];
  const parts = [];
  const tools = [];
  const content = typeof body === 'string' ? [body] : body?.content || [];
  for (const c of content) {
    if (typeof c === 'string') parts.push(c);
    else if (c?.Text) parts.push(c.Text);
    else if (c?.text) parts.push(c.text);
    else if (c?.Thinking) {
      const t = (c.Thinking.text || '').trim();
      if (t) parts.push('(pensando) ' + t);
    } else if (c?.ToolUse) {
      const input = typeof c.ToolUse.raw_input === 'string' ? c.ToolUse.raw_input : JSON.stringify(c.ToolUse.input || {});
      tools.push(c.ToolUse.name);
      parts.push(`${c.ToolUse.name}: ${input.replace(/\s+/g, ' ').slice(0, 160)}`);
    } else if (c?.ToolResult) {
      const raw = JSON.stringify(c.ToolResult).replace(/\\n/g, ' ');
      parts.push('resultado: ' + raw.slice(0, 160));
    }
  }
  return { role, tools, text: parts.join('\n').replace(/\n\s*\n+/g, '\n').slice(0, 700) };
}

const first = load(key);
if (!first) {
  console.log(`hilo "${key}" no encontrado`);
  process.exit(1);
}
let count = (first.json.messages || []).length;
console.log(`Monitorizando "${first.json.title || first.summary}" (${first.id})`);
console.log(`mensajes iniciales: ${count} | actualizado: ${first.updated_at}`);
console.log(`ventana: ${seconds}s, refresco: ${interval}ms\n`);

const t0 = Date.now();
const timer = setInterval(() => {
  const t = load(key);
  if (!t) return console.log('(el hilo desapareció de la BD)');
  const msgs = t.json.messages || [];
  if (msgs.length > count) {
    const desde = count;
    count = msgs.length;
    for (let i = desde; i < msgs.length; i++) {
      const { role, tools, text } = summarize(msgs[i]);
      const hora = new Date().toISOString().slice(11, 19);
      console.log(`[${hora}Z] #${i} ${role}${tools.length ? ' [' + tools.join(',') + ']' : ''}`);
      if (text) console.log('   ' + text.replace(/\n/g, '\n   '));
    }
    console.log(`   (total ${count} mensajes, actualizado ${t.updated_at})\n`);
  }
  if (Date.now() - t0 > seconds * 1000) {
    clearInterval(timer);
    console.log(`fin de la ventana de ${seconds}s. Sin cambios nuevos: ${count === (first.json.messages || []).length ? 'sí' : 'no'}`);
  }
}, interval);
