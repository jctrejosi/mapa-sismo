// Inspector de solo lectura de la BD de threads de Zed.
// Uso:
//   node threads-db.mjs list [n]             -> hilos recientes (id, fecha, resumen, carpeta)
//   node threads-db.mjs show <id|substr>     -> último mensaje del hilo
//   node threads-db.mjs tail <id|substr> [n] -> últimos n turnos (rol + texto corto)
//   node threads-db.mjs dump <id|substr> [n] -> últimos n turnos con más detalle
import { DatabaseSync } from 'node:sqlite';
import * as zlib from 'node:zlib';

const DB = '/home/gaia/.local/share/zed/threads/threads.db';
const db = new DatabaseSync(DB, { readOnly: true });
const [cmd = 'list', arg1, arg2] = process.argv.slice(2);

const all = (sql, ...params) => db.prepare(sql).all(...params);

function decode(data) {
  const buf = Buffer.from(data);
  try {
    return JSON.parse(zlib.zstdDecompressSync(buf).toString('utf8'));
  } catch {
    return JSON.parse(zlib.zstdDecompressSync(buf.subarray(1)).toString('utf8'));
  }
}

function pickThread(key) {
  const rows = all('select id, summary, updated_at, folder_paths, data from threads');
  if (!key) return null;
  const exact = rows.find((r) => r.id === key) || rows.find((r) => r.id.startsWith(key));
  if (exact) return exact;
  const bySummary = rows.filter((r) => (r.summary || '').toLowerCase().includes(key.toLowerCase()));
  if (bySummary.length === 1) return bySummary[0];
  return bySummary.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0] || null;
}

const CLIP = Number(process.env.CLIP || 220);

function textOf(content) {
  const parts = [];
  for (const c of content || []) {
    if (typeof c === 'string') parts.push(c);
    else if (c?.Text) parts.push(c.Text);
    else if (c?.text) parts.push(c.text);
    else if (c?.Thinking) parts.push('(pensando) ' + (c.Thinking.text || ''));
    else if (c?.ToolUse) {
      const input = typeof c.ToolUse.raw_input === 'string' ? c.ToolUse.raw_input : JSON.stringify(c.ToolUse.input || {});
      parts.push(`→ ${c.ToolUse.name} ${input.replace(/\s+/g, ' ').slice(0, CLIP)}`);
    } else if (c?.ToolResult) {
      const raw = JSON.stringify(c.ToolResult);
      parts.push(`← ${raw.replace(/\\n/g, ' ').slice(0, CLIP)}`);
    } else if (c?.Mention) parts.push(`@${c.Mention?.uri || c.Mention}`);
    else if (c?.Image) parts.push('[imagen]');
    else parts.push(`[${Object.keys(c || {}).join(',')}]`);
  }
  return parts.join('\n');
}

function turnText(m) {
  const role = Object.keys(m)[0];
  const body = m[role];
  if (typeof body === 'string') return { role, text: body };
  if (body?.content) return { role, text: textOf(body.content) };
  return { role, text: JSON.stringify(body).slice(0, CLIP) };
}

function list(n = 25) {
  const rows = all('select id, summary, updated_at, folder_paths from threads order by updated_at desc limit ?', n);
  for (const r of rows) {
    console.log(`${r.updated_at}  ${r.id.slice(0, 8)}  ${(r.summary || '(sin resumen)').slice(0, 100)}`);
    console.log(`   dir: ${(r.folder_paths || '').replace(/\n/g, ' | ').slice(0, 160)}`);
  }
}

function show(key, n = 1) {
  const t = pickThread(key);
  if (!t) return console.log('hilo no encontrado');
  const json = decode(t.data);
  const msgs = json.messages || [];
  console.log(`id=${t.id}\ntitulo=${json.title || t.summary}\nactualizado=${t.updated_at}\nmensajes=${msgs.length}`);
  console.log(`modelo=${JSON.stringify(json.model)}\n`);
  for (const m of msgs.slice(-n)) {
    const { role, text } = turnText(m);
    console.log(`=== ${role} ===`);
    console.log(text.slice(-1500));
    console.log();
  }
}

function tail(key, n = 10, detail = 400) {
  const t = pickThread(key);
  if (!t) return console.log('hilo no encontrado');
  const json = decode(t.data);
  const msgs = json.messages || [];
  console.log(`id=${t.id}\ntitulo=${json.title || t.summary}\nactualizado=${t.updated_at}\nmensajes=${msgs.length}`);
  console.log(`modelo=${JSON.stringify(json.model)}\n`);
  for (const m of msgs.slice(-n)) {
    const { role, text } = turnText(m);
    const short = text.replace(/\n+/g, '\n  ').slice(0, detail);
    console.log(`--- ${role} ---\n  ${short}`);
  }
}

if (cmd === 'list') list(Number(arg1) || 25);
else if (cmd === 'show') show(arg1, Number(arg2) || 1);
else if (cmd === 'tail') tail(arg1, Number(arg2) || 10, 400);
else if (cmd === 'dump') tail(arg1, Number(arg2) || 8, 1500);
else console.log('comandos: list [n] | show <id|substr> [n] | tail <id|substr> [n] | dump <id|substr> [n]');
