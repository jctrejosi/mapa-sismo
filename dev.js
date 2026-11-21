#!/usr/bin/env node
/**
 * Monitor sísmico — lanzador de servicios (LOCAL).
 *
 * Uso:
 *   node dev.js            # Monta los servicios YA instalados (PostgreSQL en
 *                          #   Docker + API + web + admin + bot + IA) en segundo
 *                          #   plano, espera a que respondan, imprime las URLs y
 *                          #   termina (la terminal queda libre).
 *   node dev.js --init     # Primer arranque: crea los .env que falten, instala
 *                          #   dependencias (npm/pnpm/venv), compila el backend,
 *                          #   aplica migraciones y siembra la BD desde
 *                          #   backups/bk.sql; luego monta los servicios.
 *   node dev.js <flags>    # Solo los aplicativos pedidos (+ sus dependencias).
 *   node dev.js --stop     # Detiene los servicios levantados por dev.js
 *                          #   (la BD sigue corriendo; ver --db-stop).
 *   node dev.js --migrate  # Aplica migraciones y siembra bk.sql SOLO si la BD
 *                          #   está vacía (usa --force para re-sembrar) y sale.
 *   node dev.js --backup-db          # Vuelca la BD a backups/monitor-sismico_<fecha>.dump
 *   node dev.js --restore-db         # Deja la BD como el último .dump (drop + create)
 *   node dev.js --restore-db=<ruta>  # Ídem, con un respaldo concreto.
 *   node dev.js --db-stop            # Detiene PostgreSQL local (conserva los datos).
 *   node dev.js --help               # Lista todos los comandos.
 *
 * Todo corre en local: este launcher NO habla con Supabase. Si `DATABASE_URL`
 * no apunta a la máquina local, se aborta el arranque.
 *
 * Sin dependencias externas (solo Node >= 22.12 y Docker con el plugin Compose).
 */

const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

// `windowsHide` evita consolas emergentes en Windows; en POSIX se ignora.
const spawn = (cmd, args, opts = {}) => cp.spawn(cmd, args, { windowsHide: true, ...opts });
const spawnSync = (cmd, args, opts = {}) =>
  cp.spawnSync(cmd, args, { windowsHide: true, ...opts });
// POSIX: detached ⇒ grupo propio, para matar todo el árbol con `kill -pid`.
const DETACHED = process.platform !== 'win32';
const WIN = process.platform === 'win32';

// Node >= 22.12 es obligatorio (ver .nvmrc): el stack usa `fetch` global,
// NestJS 11 y Vite 8. Con una versión anterior los errores son confusos.
const NODE_MIN = [22, 12];
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < NODE_MIN[0] || (nodeMajor === NODE_MIN[0] && nodeMinor < NODE_MIN[1])) {
  console.error(`
  ✖ Node ${process.versions.node} es demasiado antiguo; se requiere ${NODE_MIN.join('.')}+.
    Cambia de versión antes de continuar:  nvm use
`);
  process.exit(1);
}

const ROOT = __dirname;
const LOGS_DIR = path.join(ROOT, 'logs');
const PIDS_FILE = path.join(LOGS_DIR, '.pids.json');
const BACKUPS_DIR = path.join(ROOT, 'backups');
const BK_SQL = path.join(BACKUPS_DIR, 'bk.sql');
const COMPOSE_FILE = path.join(ROOT, 'db', 'docker-compose.yml');
// -p monitor_sismico: nombre de proyecto fijo y único (evita chocar con otros
// compose que también viven en carpetas "db/", p. ej. mercaldas-ecommerce).
// Los perfiles prod/dev se habilitan siempre para que compose valide las
// dependencias entre servicios (bot → backend), aunque solo se levante `db`.
const COMPOSE = [
  'compose',
  '-p',
  'monitor_sismico',
  '-f',
  COMPOSE_FILE,
  '--profile',
  'prod',
  '--profile',
  'dev',
];
const DB_CONTAINER = 'monitor-db';
const DB_NAME = 'monitor_sismico';
const DB_USER = 'postgres';
const DB_PASS = 'postgres';
const DB_PORT = 5435;

// ── Flags ───────────────────────────────────────────────────
const ARGS = process.argv.slice(2);
const INIT = ARGS.includes('--init');
const STOP = ARGS.includes('--stop');
const HELP = ARGS.includes('--help') || ARGS.includes('-h');
const FORCE = ARGS.includes('--force');
const MIGRATE = ARGS.includes('--migrate');
const BACKUP_DB = ARGS.includes('--backup-db');
const DB_STOP = ARGS.includes('--db-stop');
const RESTORE_ARG = ARGS.find((a) => a.toLowerCase().startsWith('--restore-db'));
const RESTORE_DB = Boolean(RESTORE_ARG);
const RESTORE_DB_FILE =
  RESTORE_ARG && RESTORE_ARG.includes('=')
    ? RESTORE_ARG.slice(RESTORE_ARG.indexOf('=') + 1)
    : null;

// ── .env (sin dependencias) ─────────────────────────────────
// El launcher debe poder correr antes de `--init` (sin node_modules), así que
// no usa dotenv. Carga `backend/.env` para conocer DATABASE_URL/PORT y no pisa
// variables ya definidas en el entorno del proceso.
function loadEnvFile(rel) {
  let text;
  try {
    text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  } catch {
    return;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadEnvFile('backend/.env');

// Puerto del bot: configurable (BOT_API_PORT en backend/.env) por si el 8000 está ocupado.
const BOT_PORT = Number(process.env.BOT_API_PORT) || 8000;
// La web (Vite) reenvía /bot a este destino.
process.env.BOT_PROXY_TARGET ??= `http://localhost:${BOT_PORT}`;

// ── Gestores de paquetes / Python ───────────────────────────
const PM_SHELL = WIN;
const PKG_MANAGERS = new Set(['npm', 'pnpm', 'yarn']);

function hasBin(cmd) {
  const r = spawnSync(cmd, ['--version'], { stdio: 'ignore', shell: PM_SHELL });
  return r.status === 0;
}

const PM_CANDIDATES = ['pnpm', 'npm'].filter((pm) => pm === 'npm' || hasBin(pm));
const PM = PM_CANDIDATES[0];

// En Windows el venv guarda el intérprete en Scripts\ en vez de bin/.
const PY_VENV_BIN = WIN ? ['.venv', 'Scripts', 'python.exe'] : ['.venv', 'bin', 'python'];
const PY_VENV_PY = PY_VENV_BIN.join(path.sep);

/** Intérprete base disponible (python3 → python → py -3). */
function findPython() {
  for (const cmd of [['python3'], ['python'], ['py', '-3']]) {
    const r = spawnSync(cmd[0], [...cmd.slice(1), '--version'], { stdio: 'ignore' });
    if (r.status === 0) return cmd;
  }
  return null;
}
const PY_BASE = findPython();
const PYTHON_DEPS = {
  marker: PY_VENV_BIN,
  markerType: 'file',
  // null ⇒ no hay Python instalado; `ensureDeps` lo reporta y omite el servicio.
  installFn: PY_BASE
    ? (cwd) => {
        // `python -m venv` falla si al sistema le falta python3-venv (Debian/
        // Ubuntu); en ese caso se intenta con virtualenv, que instala pip solo.
        let r = spawnSync(PY_BASE[0], [...PY_BASE.slice(1), '-m', 'venv', '.venv'], {
          cwd,
          stdio: 'inherit',
        });
        if (r.status !== 0) {
          console.warn('    · python -m venv falló (¿falta python3-venv?); probando virtualenv...');
          r = spawnSync(PY_BASE[0], [...PY_BASE.slice(1), '-m', 'virtualenv', '.venv'], {
            cwd,
            stdio: 'inherit',
          });
        }
        if (r.status !== 0) return false;
        const pip = spawnSync(
          PY_VENV_PY,
          ['-m', 'pip', 'install', '-r', 'requirements.txt'],
          { cwd, stdio: 'inherit' },
        );
        return pip.status === 0;
      }
    : null,
};

const NPM_DEPS = { marker: ['node_modules'], markerType: 'dir', install: [['npm', 'install']] };
const PNPM_DEPS = { marker: ['node_modules'], markerType: 'dir', installers: PM_CANDIDATES };

const C = {
  backend: '\x1b[35m',
  web: '\x1b[32m',
  admin: '\x1b[34m',
  bot: '\x1b[36m',
  ia: '\x1b[33m',
  db: '\x1b[90m',
  reset: '\x1b[0m',
};

// ── Servicios ───────────────────────────────────────────────
// `dir` es relativa a la raíz; `port` es el puerto en el que DEBE escuchar cada
// servicio (se inyecta como PORT para que no hereden el del backend).
const SERVICES = [
  {
    name: 'backend',
    dir: 'backend',
    url: 'http://localhost:3000/api',
    port: 3000,
    dev: ['npm', 'run', 'start:dev'],
    build: [['npm', 'run', 'build']],
    deps: NPM_DEPS,
  },
  {
    name: 'web',
    dir: 'interfaz web',
    url: 'http://localhost:8080',
    port: 8080,
    // El front trae pnpm-lock.yaml: se prefiere pnpm (con npm como respaldo).
    dev: [PM, 'run', 'dev'],
    deps: PNPM_DEPS,
    lan: true,
  },
  {
    name: 'admin',
    dir: 'interfaz web admin',
    url: 'http://localhost:8081',
    port: 8081,
    dev: ['npm', 'run', 'dev'],
    deps: NPM_DEPS,
    lan: true,
  },
  {
    name: 'bot',
    dir: 'bot',
    url: `http://localhost:${BOT_PORT}`,
    port: BOT_PORT,
    dev: null, // se resuelve en resolveCmd() (intérprete del venv)
    deps: PYTHON_DEPS,
  },
  {
    name: 'ia',
    dir: 'ia-service',
    url: 'http://localhost:8100',
    port: 8100,
    dev: null, // se resuelve en resolveCmd() (intérprete del venv)
    deps: PYTHON_DEPS,
  },
];

// ── Selección por aplicativo (flags --x) ────────────────────
// Cada app declara sus dependencias: pedir `--web` levanta también API + BD.
const APP_ALIASES = {
  api: 'backend',
  backend: 'backend',
  web: 'web',
  client: 'web',
  admin: 'admin',
  bot: 'bot',
  ia: 'ia',
  'ia-service': 'ia',
};

const APP_DEPENDS = {
  backend: ['db'],
  web: ['backend'],
  admin: ['backend'],
  bot: ['backend'],
  ia: [],
};

const NO_SELECTOR_FLAGS = new Set([
  '--init',
  '--stop',
  '--help',
  '-h',
  '--migrate',
  '--force',
  '--backup-db',
  '--restore-db',
  '--restore-db=',
  '--db-stop',
]);

/** Flags `--x` no reconocidos. Si hay alguno, el launcher no ejecuta nada. */
function unknownFlags() {
  const valid = new Set(
    [...NO_SELECTOR_FLAGS, ...Object.keys(APP_ALIASES).map((k) => `--${k}`)].map((f) =>
      f.toLowerCase(),
    ),
  );
  return ARGS.filter((a) => {
    if (!a.startsWith('--')) return false;
    return !valid.has(a.toLowerCase().split('=')[0]);
  });
}

/** null ⇒ levantar todo (comportamiento por defecto). */
function resolveSelection() {
  const requested = ARGS.filter((a) => a.startsWith('--'))
    .map((a) => a.toLowerCase().split('=')[0])
    .filter((k) => !NO_SELECTOR_FLAGS.has(k))
    .map((k) => k.slice(2));
  if (requested.length === 0) return null;
  const names = requested.map((r) => APP_ALIASES[r]).filter((n) => n !== undefined);
  if (names.length === 0) return null;

  const out = [];
  const seen = new Set();
  const add = (n) => {
    for (const dep of APP_DEPENDS[n] ?? []) add(dep);
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  };
  for (const n of names) add(n);
  return out; // orden de arranque: dependencias primero
}

function selectionLabel(plan) {
  if (!plan) return 'todo';
  const apps = plan.filter((n) => n !== 'db');
  return apps.length ? apps.join(' + ') : 'solo PostgreSQL';
}

// ── Utilidades ──────────────────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function waitForPort(port, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      const sock = net.connect({ host: '127.0.0.1', port });
      const done = (ok) => {
        sock.destroy();
        if (ok) resolve(true);
        else if (Date.now() > deadline) resolve(false);
        else setTimeout(attempt, 500);
      };
      sock.once('connect', () => done(true));
      sock.once('error', () => done(false));
    };
    attempt();
  });
}

async function waitForHttp(url, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      /* aún no responde */
    }
    await sleep(1000);
  }
  return false;
}

/** Mata el proceso que esté escuchando en `port` (fuser, con fallback lsof). */
function killPort(port) {
  spawnSync('fuser', ['-k', `${port}/tcp`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const r = spawnSync('lsof', ['-ti', `tcp:${port}`], { encoding: 'utf8' });
  if (r.status === 0) {
    for (const pid of String(r.stdout || '').trim().split(/\s+/).filter(Boolean)) {
      try {
        process.kill(Number(pid), 'SIGKILL');
      } catch {
        /* ya terminó */
      }
    }
  }
}

/**
 * Mata procesos de servicio de ESTE proyecto que hayan quedado huérfanos
 * (supervisores `nest --watch`, vite o uvicorn de ejecuciones anteriores).
 * Sin esto, varios watchers se pelean por el mismo puerto y Vite responde
 * 502 de forma intermitente en todas las rutas /api/*.
 */
function killStaleServiceProcesses() {
  if (WIN) return;
  const r = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  if (r.status !== 0) return;
  const needles = [
    path.join(ROOT, 'backend', 'node_modules', '.bin', 'nest'),
    path.join(ROOT, 'backend', 'dist', 'src', 'main'),
    path.join(ROOT, 'interfaz web', 'node_modules', '.bin', 'vite'),
    path.join(ROOT, 'interfaz web admin', 'node_modules', '.bin', 'vite'),
    path.join(ROOT, 'bot', '.venv', 'bin', 'python'),
    path.join(ROOT, 'ia-service', '.venv', 'bin', 'python'),
  ];
  for (const line of String(r.stdout || '').split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    if (!needles.some((needle) => m[2].includes(needle))) continue;
    try {
      process.kill(Number(m[1]), 'SIGKILL');
    } catch {
      /* ya terminó */
    }
  }
}

function dirHasContent(p) {
  try {
    return fs.readdirSync(p).length > 0;
  } catch {
    return false;
  }
}

/** Abre (append) el log del servicio y escribe el encabezado de ejecución. */
function openLog(name) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  const fd = fs.openSync(path.join(LOGS_DIR, `${name}.log`), 'a');
  fs.writeSync(
    fd,
    `\n${'='.repeat(72)}\n[${new Date().toLocaleString('es-CO')}] — Ejecución iniciada\n${'='.repeat(72)}\n`,
  );
  return fd;
}

function lanIp() {
  try {
    const out = spawnSync('hostname', ['-I'], { encoding: 'utf8' }).stdout.trim();
    return (
      out.split(/\s+/).find((i) => {
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(i)) return false;
        if (i.startsWith('127.') || i.startsWith('169.254.')) return false;
        if (i.startsWith('172.')) return false; // redes Docker
        return true;
      }) || null
    );
  } catch {
    return null;
  }
}

// ── Registro de PIDs (para --stop) ──────────────────────────
function readPids() {
  try {
    return JSON.parse(fs.readFileSync(PIDS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function registerPid(name, pid) {
  const pids = readPids();
  pids[name] = pid;
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.writeFileSync(PIDS_FILE, JSON.stringify(pids, null, 2));
}

// ── Entorno (.env) ──────────────────────────────────────────
// En un clon limpio se crean los .env locales que falten (nunca se
// sobrescriben). Para backend se usa una plantilla LOCAL, no `.env.example`:
// ese ejemplo apunta a Supabase y este launcher es solo local.
const BACKEND_ENV_LOCAL = `# ── Entorno LOCAL (generado por dev.js) ──────────────────────────────
# PostgreSQL local que levanta dev.js en Docker (db/docker-compose.yml).
# NO usar aquí la URL de Supabase: el backend correría migraciones contra
# producción.
DATABASE_URL=postgresql://postgres:postgres@localhost:${DB_PORT}/${DB_NAME}
DB_SSL=false

ADMIN_PASSWORD=admin123
ADMIN_EDIT=admin-edit-2026

PORT=3000
UPLOAD_DIR=./uploads

FRONTEND_ORIGIN=http://localhost:8080,http://localhost:8081,http://localhost:5173,http://localhost:8443,http://localhost:8444

CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
FRONTEND_URL=https://monitor-sismico.jcti.xyz

BOT_SERVICE_URL=http://localhost:8000
IA_SERVICE_URL=http://localhost:8100
`;

const ENV_BOOTSTRAP = [
  { dest: 'backend/.env', content: BACKEND_ENV_LOCAL },
  { dest: 'db/.env', content: 'ADMIN_PASSWORD=admin123\n' },
  { dest: 'bot/.env', tpl: 'bot/.env.example' },
  { dest: 'ia-service/.env', tpl: 'ia-service/.env.example' },
];

function ensureEnvFiles() {
  for (const { dest, tpl, content } of ENV_BOOTSTRAP) {
    const destPath = path.join(ROOT, dest);
    if (fs.existsSync(destPath)) continue;
    if (content !== undefined) {
      fs.writeFileSync(destPath, content);
      console.log(`${C.db}[env]${C.reset} 📄 ${dest} creado (plantilla local) — revisa los valores`);
      continue;
    }
    const tplPath = path.join(ROOT, tpl);
    if (!fs.existsSync(tplPath)) continue;
    fs.copyFileSync(tplPath, destPath);
    console.log(`${C.db}[env]${C.reset} 📄 ${dest} creado desde ${tpl} — revisa los valores`);
  }
}

/**
 * Este launcher es SOLO local: si DATABASE_URL no apunta a esta máquina se
 * aborta (así es imposible migrar/sembrar producción por accidente).
 */
function assertLocalDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error(
      `\n  ✖ Falta DATABASE_URL en backend/.env (o no se pudo leer).\n` +
        `    Crea backend/.env con: DATABASE_URL=postgresql://postgres:postgres@localhost:${DB_PORT}/${DB_NAME}\n`,
    );
    return false;
  }
  let host = null;
  try {
    host = new URL(url).hostname;
  } catch {
    host = null;
  }
  const local = ['localhost', '127.0.0.1', '::1', '0.0.0.0', 'db'];
  if (!host || !local.includes(host)) {
    console.error(
      `\n  ✖ DATABASE_URL apunta a "${host || url}".\n` +
        `    Este launcher es solo local (nada de Supabase). Corrige backend/.env.\n`,
    );
    return false;
  }
  return true;
}

// ── Docker / PostgreSQL ─────────────────────────────────────
function composeRun(args) {
  return spawnSync('docker', [...COMPOSE, ...args], { stdio: 'inherit' });
}

function ensureDocker() {
  const r = spawnSync('docker', ['--version'], { stdio: 'ignore' });
  if (r.status !== 0) {
    console.error('  ✖ Docker no está instalado o no corre. Instálalo y vuelve a intentar.');
    return false;
  }
  return true;
}

function startDatabase() {
  console.log(`${C.db}[db]${C.reset} 🐘 PostgreSQL local en :${DB_PORT}...`);
  const r = composeRun(['up', '-d', 'db']);
  if (r.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ no se pudo levantar PostgreSQL (docker compose up -d db)`);
    return false;
  }
  return true;
}

function stopDatabase() {
  if (Object.keys(readPids()).length) {
    console.warn(
      `${C.db}[db]${C.reset} ⚠️  hay servicios corriendo; detenlos antes con: node dev.js --stop`,
    );
  }
  console.log(`${C.db}[db]${C.reset} ⏹  deteniendo PostgreSQL local (los datos se conservan)...`);
  const r = composeRun(['stop', 'db']);
  if (r.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ no se pudo detener PostgreSQL.`);
    return 1;
  }
  return 0;
}

/** Ejecuta SQL dentro del contenedor. Devuelve { status, stdout, stderr }. */
function psql(query, { database = DB_NAME, tuples = false } = {}) {
  const args = [
    'exec',
    '-e',
    `PGPASSWORD=${DB_PASS}`,
    DB_CONTAINER,
    'psql',
    '-U',
    DB_USER,
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
  ];
  if (tuples) args.push('-tA');
  args.push('-c', query);
  return spawnSync('docker', args, { encoding: 'utf8' });
}

/** ¿La BD ya tiene esquema? null ⇒ no se pudo verificar. */
function dbInitialized() {
  const r = psql("SELECT to_regclass('public.sectores') IS NOT NULL", { tuples: true });
  if (r.status !== 0) return null;
  warnDbErr(r.stderr);
  return String(r.stdout || '').trim() === 't';
}

function sectorCount() {
  const r = psql('SELECT count(*) FROM sectores', { tuples: true });
  if (r.status !== 0) return 0;
  return Number(String(r.stdout || '').trim()) || 0;
}

function warnDbErr(stderr) {
  const msg = String(stderr || '').trim();
  if (msg) console.warn(`${C.db}[db]${C.reset} ${msg.split('\n')[0]}`);
}

// ── Migraciones y semilla (bk.sql) ──────────────────────────
function runMigrations() {
  console.log(`${C.db}[db]${C.reset} 🧱 aplicando migraciones (drizzle)...`);
  const r = spawnSync('npm', ['run', 'db:migrate'], {
    cwd: path.join(ROOT, 'backend'),
    stdio: 'inherit',
    shell: PM_SHELL && PKG_MANAGERS.has('npm'),
  });
  if (r.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ fallaron las migraciones.`);
    return false;
  }
  return true;
}

/** Compila el backend si falta `dist/scripts/merge-bk.js`. */
function ensureBackendBuild() {
  const js = path.join(ROOT, 'backend', 'dist', 'scripts', 'merge-bk.js');
  if (fs.existsSync(js)) return true;
  console.log(`${C.db}[db]${C.reset} 🔨 compilando backend (dist/scripts/merge-bk.js)...`);
  const r = spawnSync('npm', ['run', 'build'], {
    cwd: path.join(ROOT, 'backend'),
    stdio: 'inherit',
    shell: PM_SHELL && PKG_MANAGERS.has('npm'),
  });
  return r.status === 0 && fs.existsSync(js);
}

/**
 * Siembra la BD local desde `backups/bk.sql` (dump MySQL legado) con
 * `merge-bk.js`: inserta solo lo que falta y fija las secuencias. No borra nada.
 */
function seedFromBk() {
  if (!fs.existsSync(BK_SQL)) {
    console.warn(`${C.db}[db]${C.reset} ⚠️  No existe backups/bk.sql; se omite la semilla.`);
    return true;
  }
  if (!ensureBackendBuild()) {
    console.error(`${C.db}[db]${C.reset} ✘ el backend no compiló; no se puede sembrar bk.sql.`);
    return false;
  }
  console.log(`${C.db}[db]${C.reset} 🌱 sembrando desde backups/bk.sql (merge idempotente)...`);
  const r = spawnSync(process.execPath, ['dist/scripts/merge-bk.js', BK_SQL], {
    cwd: path.join(ROOT, 'backend'),
    stdio: 'inherit',
  });
  if (r.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ falló la siembra de bk.sql.`);
    return false;
  }
  return true;
}

/** Dependencias del backend (migraciones y merge-bk viven ahí). */
function ensureApiDeps() {
  return ensureDeps(SERVICES.find((s) => s.name === 'backend'));
}

// ── Dependencias ────────────────────────────────────────────
/** Instala las dependencias de un servicio si no están (node_modules/.venv). */
function ensureDeps(svc) {
  const color = C[svc.name] || '';
  const cwd = path.join(ROOT, svc.dir);
  const markerPath = path.join(cwd, ...svc.deps.marker);
  const installed =
    svc.deps.markerType === 'file' ? fs.existsSync(markerPath) : dirHasContent(markerPath);
  if (installed) return true;

  console.log(`${color}[${svc.name}]${C.reset} 📦 instalando dependencias...`);

  // Candidatos en orden (pnpm → npm): gana el primero que instale bien.
  if (svc.deps.installers) {
    for (const pm of svc.deps.installers) {
      console.log(`${color}[${svc.name}]${C.reset}    · ${pm} install`);
      const r = spawnSync(pm, ['install'], { cwd, stdio: 'inherit', shell: PM_SHELL });
      if (r.status === 0) {
        console.log(`${color}[${svc.name}]${C.reset} ✅ dependencias listas (${pm})`);
        return true;
      }
      console.warn(
        `${color}[${svc.name}]${C.reset} ⚠️  "${pm} install" falló; probando con el siguiente gestor...`,
      );
    }
    console.error(
      `${color}[${svc.name}]${C.reset} ✘ no se pudieron instalar las dependencias — se omite este servicio`,
    );
    return false;
  }

  // Python: instalador propio (venv + pip) con fallback a virtualenv.
  if (svc.deps.installFn) {
    const ok = svc.deps.installFn(cwd);
    if (!ok) {
      console.error(
        `${color}[${svc.name}]${C.reset} ✘ falló la instalación de dependencias — se omite este servicio`,
      );
      return false;
    }
    console.log(`${color}[${svc.name}]${C.reset} ✅ dependencias listas`);
    return true;
  }

  if (!svc.deps.install) {
    console.error(
      `${color}[${svc.name}]${C.reset} ✘ no se encontró Python (python3/python/py); instálalo y reintenta — se omite este servicio`,
    );
    return false;
  }

  for (const step of svc.deps.install) {
    const r = spawnSync(step[0], step.slice(1), {
      cwd,
      stdio: 'inherit',
      shell: PM_SHELL && PKG_MANAGERS.has(step[0]),
    });
    if (r.status !== 0) {
      console.error(
        `${color}[${svc.name}]${C.reset} ✘ falló la instalación: ${step.join(' ')} — se omite este servicio`,
      );
      return false;
    }
  }
  console.log(`${color}[${svc.name}]${C.reset} ✅ dependencias listas`);
  return true;
}

function depsInstalled(svc) {
  const markerPath = path.join(ROOT, svc.dir, ...svc.deps.marker);
  return svc.deps.markerType === 'file'
    ? fs.existsSync(markerPath)
    : dirHasContent(markerPath);
}

/** Compila un servicio que declare `build` (solo lo usa `--init`). */
function buildService(svc) {
  if (!Array.isArray(svc.build) || svc.build.length === 0) return true;
  const color = C[svc.name] || '';
  const cwd = path.join(ROOT, svc.dir);
  console.log(`${color}[${svc.name}]${C.reset} 🔨 compilando...`);
  for (const step of svc.build) {
    const r = spawnSync(step[0], step.slice(1), {
      cwd,
      stdio: 'inherit',
      shell: PM_SHELL && PKG_MANAGERS.has(step[0]),
    });
    if (r.status !== 0) {
      console.warn(
        `${color}[${svc.name}]${C.reset} ⚠️  falló el build: ${step.join(' ')} (se continúa; en dev no es imprescindible)`,
      );
      return false;
    }
  }
  console.log(`${color}[${svc.name}]${C.reset} ✅ build listo`);
  return true;
}

// ── Arranque de servicios ───────────────────────────────────
function resolveCmd(svc) {
  if (svc.name === 'bot' || svc.name === 'ia') {
    // Se invoca el intérprete del venv directamente (no `bash dev.sh`): así
    // funciona igual en Linux/macOS y en Windows.
    const py = path.join(ROOT, svc.dir, PY_VENV_PY);
    if (!fs.existsSync(py)) {
      const base = (PY_BASE || ['python3']).join(' ');
      console.warn(
        `${C[svc.name]}[${svc.name}]${C.reset} ⚠️  ${svc.dir}/.venv no existe — crealo con: ` +
          `${base} -m venv ${svc.dir}/.venv && ${path.join(svc.dir, PY_VENV_PY)} -m pip install -r ${svc.dir}/requirements.txt`,
      );
      return null;
    }
    return [
      py,
      '-m',
      'uvicorn',
      'app.main:app',
      '--host',
      '0.0.0.0',
      '--port',
      String(svc.port),
      '--reload',
    ];
  }
  return svc.dev;
}

function startService(svc) {
  const color = C[svc.name] || '';
  const ip = svc.lan ? lanIp() : null;
  console.log(
    `${color}[${svc.name}]${C.reset} ▶ ${svc.url}` +
      (ip ? `  (red local: http://${ip}:${svc.port})` : '') +
      `  (log: logs/${svc.name}.log)`,
  );

  const cmd = resolveCmd(svc);
  if (!cmd) return null;

  killPort(svc.port);
  sleepSync(800); // dar tiempo a que el SO libere el socket

  const fd = openLog(svc.name);
  const child = spawn(cmd[0], cmd.slice(1), {
    cwd: path.join(ROOT, svc.dir),
    stdio: ['ignore', fd, fd],
    detached: DETACHED, // POSIX: grupo propio · Windows: sin consola
    shell: PM_SHELL && PKG_MANAGERS.has(cmd[0]), // solo npm/pnpm (.cmd); el Python del venv va sin shell (rutas con espacios)
    // Cada servicio escucha en SU puerto: no debe heredar el PORT del backend
    // que `loadEnvFile` dejó en process.env (p. ej. Vite terminaría en :3000).
    env: { ...process.env, PORT: String(svc.port) },
  });
  child.on('error', (err) => {
    console.error(`${color}[${svc.name}]${C.reset} ✘ no se pudo arrancar: ${err.message}`);
  });
  child.unref(); // no mantener vivo al padre por el hijo
  fs.closeSync(fd); // el hijo heredó su propio fd del archivo
  if (child.pid) registerPid(svc.name, child.pid);
  return child.pid || null;
}

// ── Detención ───────────────────────────────────────────────
function stopAll() {
  const pids = readPids();
  const entries = Object.entries(pids);
  if (!entries.length) console.log('No hay servicios registrados (logs/.pids.json).');

  for (const [name, pid] of entries) {
    try {
      if (WIN) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F']);
      else process.kill(-pid, 'SIGTERM'); // todo el grupo (procesos desacoplados)
      console.log(`⏹  ${name} (pid ${pid})`);
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
        console.log(`⏹  ${name} (pid ${pid})`);
      } catch {
        console.log(`  ${name} ya no estaba corriendo`);
      }
    }
  }

  // Red de seguridad: liberar los puertos de los servicios.
  for (const svc of SERVICES) killPort(svc.port);
  // Y matar supervisores viejos que pudieran quedar fuera de `.pids.json`
  // (p. ej. varios `nest --watch` peleando por el puerto → 502 intermitentes).
  killStaleServiceProcesses();

  try {
    fs.unlinkSync(PIDS_FILE);
  } catch {
    /* noop */
  }
  sleepSync(400);
  console.log('\n💡 PostgreSQL sigue corriendo (los datos se conservan).');
  console.log('   Para detenerlo: node dev.js --db-stop');
}

// ── Tareas de BD (se ejecutan y terminan) ───────────────────
const stamp = (d = new Date()) =>
  d.getFullYear() +
  String(d.getMonth() + 1).padStart(2, '0') +
  String(d.getDate()).padStart(2, '0') +
  '-' +
  String(d.getHours()).padStart(2, '0') +
  String(d.getMinutes()).padStart(2, '0') +
  String(d.getSeconds()).padStart(2, '0');

/** Último .dump de backups/ (o el indicado). */
function resolveBackup(explicit) {
  if (explicit) {
    const p = path.resolve(process.cwd(), explicit);
    if (!fs.existsSync(p)) return { error: `No existe el respaldo ${p}` };
    return { file: p };
  }
  let files = [];
  try {
    files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.endsWith('.dump'))
      .map((f) => {
        const p = path.join(BACKUPS_DIR, f);
        return { p, mtime: fs.statSync(p).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    /* sin carpeta de respaldos */
  }
  if (!files.length) {
    return { error: 'No hay respaldos .dump en backups/' };
  }
  return { file: files[0].p };
}

async function runBackupDb() {
  if (!ensureDocker() || !startDatabase()) return 1;
  if (!(await waitForPort(DB_PORT, 90000))) {
    console.error(`${C.db}[db]${C.reset} ✘ PostgreSQL no responde en :${DB_PORT}.`);
    return 1;
  }
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const out = path.join(BACKUPS_DIR, `${DB_NAME}_${stamp()}.dump`);
  console.log(`${C.db}[db]${C.reset} 💾 volcando la BD a ${path.relative(ROOT, out)}...`);
  const fd = fs.openSync(out, 'w');
  const r = spawnSync(
    'docker',
    ['exec', '-e', `PGPASSWORD=${DB_PASS}`, DB_CONTAINER, 'pg_dump', '-U', DB_USER, '-Fc', DB_NAME],
    { stdio: ['ignore', fd, 'inherit'] },
  );
  fs.closeSync(fd);
  if (r.status !== 0) {
    try {
      fs.unlinkSync(out);
    } catch {
      /* noop */
    }
    console.error(`${C.db}[db]${C.reset} ✘ pg_dump falló; no se generó el respaldo.`);
    return 1;
  }
  const mb = (fs.statSync(out).size / (1024 * 1024)).toFixed(1);
  console.log(`${C.db}[db]${C.reset} ✅ respaldo listo: ${path.relative(ROOT, out)} (${mb} MB)`);
  return 0;
}

/** ¿El archivo es un dump custom de pg_dump (cabecera "PGDMP")? */
function isPgDump(file) {
  const buf = Buffer.alloc(5);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, 5, 0);
  } finally {
    fs.closeSync(fd);
  }
  return buf.toString('latin1') === 'PGDMP';
}

async function runRestoreDb(file) {
  const src = resolveBackup(file);
  if (src.error) {
    console.error(`${C.db}[db]${C.reset} ✘ ${src.error}`);
    console.error(`${C.db}[db]${C.reset} 💡 Crea un respaldo con: node dev.js --backup-db`);
    return 1;
  }

  // El DROP DATABASE corta las conexiones activas: si los servicios siguen
  // corriendo, el backend muere con un error de pool. Se detienen primero.
  const registered = Object.keys(readPids());
  if (registered.length) {
    console.log(
      `${C.db}[db]${C.reset} ⏹  deteniendo servicios antes de reemplazar la BD (${registered.join(', ')})...`,
    );
    stopAll();
  }

  if (!ensureDocker() || !startDatabase()) return 1;
  if (!(await waitForPort(DB_PORT, 90000))) {
    console.error(`${C.db}[db]${C.reset} ✘ PostgreSQL no responde en :${DB_PORT}.`);
    return 1;
  }

  console.log(`${C.db}[db]${C.reset} 📦 restaurando desde ${path.relative(ROOT, src.file)}`);
  console.log(`${C.db}[db]${C.reset} ⚠️  la base "${DB_NAME}" se reemplaza por completo (drop + create).`);

  const drop = psql(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);`, { database: 'postgres' });
  if (drop.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ no se pudo eliminar la base:\n${String(drop.stderr || '').trim()}`);
    return 1;
  }
  const create = psql(`CREATE DATABASE ${DB_NAME};`, { database: 'postgres' });
  if (create.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ no se pudo crear la base:\n${String(create.stderr || '').trim()}`);
    return 1;
  }

  const custom = isPgDump(src.file);
  const args = custom
    ? ['exec', '-i', '-e', `PGPASSWORD=${DB_PASS}`, DB_CONTAINER, 'pg_restore', '-U', DB_USER, '-d', DB_NAME, '--no-owner', '--exit-on-error']
    : ['exec', '-i', '-e', `PGPASSWORD=${DB_PASS}`, DB_CONTAINER, 'psql', '-U', DB_USER, '-d', DB_NAME, '-v', 'ON_ERROR_STOP=1'];

  const fd = fs.openSync(src.file, 'r');
  const r = spawnSync('docker', args, { stdio: [fd, 'inherit', 'inherit'] });
  fs.closeSync(fd);
  if (r.status !== 0) {
    console.error(`${C.db}[db]${C.reset} ✘ la restauración falló.`);
    if (!custom) {
      console.error(
        `${C.db}[db]${C.reset} 💡 Este archivo no es un dump de PostgreSQL. Para el legado MySQL ` +
          `(backups/bk.sql) usa: node dev.js --migrate --force`,
      );
    }
    return 1;
  }
  console.log(`${C.db}[db]${C.reset} ✅ restauración completa (sectores: ${sectorCount()})`);
  console.log(`${C.db}[db]${C.reset} 💡 Vuelve a montar los servicios con: node dev.js`);
  return 0;
}

async function runMigrate() {
  if (!ensureDocker() || !startDatabase()) return 1;
  if (!(await waitForPort(DB_PORT, 90000))) {
    console.error(`${C.db}[db]${C.reset} ✘ PostgreSQL no responde en :${DB_PORT}.`);
    return 1;
  }
  if (!ensureApiDeps()) return 1;
  if (!runMigrations()) return 1;

  const count = sectorCount();
  if (count === 0 || FORCE) {
    if (!seedFromBk()) return 1;
  } else {
    console.log(
      `${C.db}[db]${C.reset} ℹ️  la BD ya tiene ${count} sectores: no se siembra nada (usa --force para re-sembrar bk.sql).`,
    );
  }
  console.log(`${C.db}[db]${C.reset} ✅ BD lista (sectores: ${sectorCount()})`);
  return 0;
}

// ── Preparación de la BD al montar ──────────────────────────
async function prepareDatabase({ init = false } = {}) {
  if (!startDatabase()) return false;
  if (!(await waitForPort(DB_PORT, 90000))) {
    console.warn(
      `${C.db}[db]${C.reset} ⚠️  PostgreSQL no responde en :${DB_PORT}; el backend reintentará al conectar.`,
    );
    return true;
  }

  const initialized = dbInitialized();
  if (init || initialized === false) {
    if (!ensureApiDeps()) return false;
    if (!runMigrations()) return false;
  }

  if (sectorCount() === 0 || FORCE) {
    if (!seedFromBk()) return false;
  } else if (init) {
    console.log(
      `${C.db}[db]${C.reset} ℹ️  la BD ya tenía datos; no se re-siembra (usa --migrate --force si lo necesitas).`,
    );
  }

  console.log(`${C.db}[db]${C.reset} ✅ BD lista (sectores: ${sectorCount()})`);
  return true;
}

// ── Ayuda ───────────────────────────────────────────────────
const APP_LABELS = {
  backend: 'API backend (NestJS + Drizzle)',
  web: 'Interfaz web pública (Vite)',
  admin: 'Panel de administración (Vite)',
  bot: 'Bot Sísmico (FastAPI)',
  ia: 'Servicio de clasificación IA (FastAPI)',
};

function helpDeps(name) {
  const deps = (APP_DEPENDS[name] ?? []).map((d) => (d === 'db' ? 'PostgreSQL' : d));
  return deps.length ? '  ← requiere ' + deps.join(' + ') : '';
}

function printHelp() {
  const out = [];
  out.push('🧪 Monitor sísmico launcher — comandos implementados (node dev.js en la raíz)');
  out.push('');
  out.push('USO');
  out.push('  node dev.js                     → SOLO monta los servicios ya instalados (no instala ni compila)');
  out.push('  node dev.js --init              → primer arranque: .env + dependencias + build + migraciones + semilla');
  out.push('  node dev.js <flags>             → solo los aplicativos pedidos (+ sus dependencias)');
  out.push('  node dev.js --stop              → detiene los servicios levantados por dev.js');
  out.push('  node dev.js --db-stop           → detiene PostgreSQL local (conserva los datos)');
  out.push('  node dev.js --migrate           → aplica migraciones y siembra bk.sql solo si la BD está vacía');
  out.push('  node dev.js --migrate --force   → re-siembra bk.sql (merge idempotente; no borra nada)');
  out.push('  node dev.js --backup-db         → vuelca la BD a backups/monitor-sismico_<fecha>.dump');
  out.push('  node dev.js --restore-db        → restaura el último .dump (drop + create) y sale');
  out.push('  node dev.js --restore-db=<ruta> → ídem, con un respaldo concreto');
  out.push('  node dev.js --help              → esta ayuda');
  out.push('');
  out.push('APLICATIVOS (cada uno levanta sus dependencias)');
  for (const svc of SERVICES) {
    const flags = Object.entries(APP_ALIASES)
      .filter(([, n]) => n === svc.name)
      .map(([k]) => '--' + k);
    out.push(
      `  ${flags.join(', ').padEnd(26)} ${APP_LABELS[svc.name].padEnd(42)} ${svc.url}${helpDeps(svc.name)}`,
    );
  }
  out.push('');
  out.push('EJEMPLOS');
  out.push('  node dev.js --web               → web + API + PostgreSQL');
  out.push('  node dev.js --api --bot         → API + bot + PostgreSQL');
  out.push('  node dev.js --admin             → panel admin + API + PostgreSQL');
  out.push('');
  out.push('NOTAS');
  out.push('  · Todo corre en local; el launcher aborta si DATABASE_URL no apunta a esta máquina.');
  out.push(`  · Logs por servicio en logs/ (${SERVICES.map((s) => s.name).join(', ')}).`);
  out.push('  · La semilla local es backups/bk.sql (dump MySQL legado, merge idempotente).');
  console.log(out.join('\n'));
}

function printSummary(services, wantDb) {
  const ip = lanIp();
  const url = (name) => services.find((s) => s.name === name)?.url;
  const lines = [];
  lines.push('');
  lines.push('  ✔ Servicios corriendo en segundo plano (logs en logs/)');
  lines.push('');
  if (url('web')) {
    lines.push(
      `  Interfaz web    ${url('web')}` + (ip ? `   (red local: http://${ip}:8080)` : ''),
    );
  }
  if (url('admin')) {
    const pass = process.env.ADMIN_PASSWORD || 'admin123';
    lines.push(
      `  Panel admin     ${url('admin')}` +
        (ip ? `   (red local: http://${ip}:8081)` : '') +
        `   clave: ${pass}`,
    );
  }
  if (url('backend')) lines.push(`  API             ${url('backend')}/...`);
  if (url('bot')) lines.push(`  Bot Sísmico        ${url('bot')}`);
  if (url('ia')) lines.push(`  IA (clasifica)  ${url('ia')}`);
  if (wantDb) lines.push(`  PostgreSQL      localhost:${DB_PORT} (Docker, datos en volumen)`);
  lines.push('');
  lines.push('  Parar:  node dev.js --stop');
  lines.push('  BD:     node dev.js --db-stop  ·  respaldo: node dev.js --backup-db');
  console.log(lines.join('\n'));
}

// ── Montaje ─────────────────────────────────────────────────
function waitForServices(services) {
  const jobs = [];
  for (const svc of services) {
    if (svc.name === 'backend') {
      jobs.push(waitForHttp('http://localhost:3000/api/stats?ciudad=manizales', 180000));
    } else if (svc.name === 'web' || svc.name === 'admin') {
      jobs.push(waitHttpOrPort(svc));
    } else {
      jobs.push(waitPortOrWarn(svc));
    }
  }
  return Promise.all(jobs);
}

async function waitHttpOrPort(svc) {
  const ok = await waitForHttp(svc.url, 60000);
  if (!ok) console.warn(`${C[svc.name]}[${svc.name}]${C.reset} ⚠️  no responde en ${svc.url}; revisa logs/${svc.name}.log`);
}

async function waitPortOrWarn(svc) {
  const ok = await waitForPort(svc.port, 45000);
  if (!ok) console.warn(`${C[svc.name]}[${svc.name}]${C.reset} ⚠️  no responde en :${svc.port}; revisa logs/${svc.name}.log`);
}

async function mount() {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  ensureEnvFiles();

  const plan = resolveSelection();
  const selected = plan === null ? SERVICES.map((s) => s.name) : plan.filter((n) => n !== 'db');
  const services = SERVICES.filter((s) => selected.includes(s.name));
  const wantDb = plan === null || plan.includes('db');

  console.log(
    `🧪 Monitor sísmico — modo DEV · selección: ${selectionLabel(plan)}  (logs → logs/*.log)\n`,
  );

  // Si hay una ejecución anterior registrada, se detiene antes de montar: así
  // no quedan supervisores viejos peleando por los mismos puertos.
  if (Object.keys(readPids()).length) {
    console.log('🔁 Deteniendo la ejecución anterior antes de montar...');
    stopAll();
  }

  if (!ensureDocker()) return 1;
  if (wantDb && !assertLocalDatabase()) return 1;

  if (PM === 'npm' && services.some((s) => s.deps === PNPM_DEPS)) {
    console.warn(
      `${C.web}[web]${C.reset} ⚠️  pnpm no está instalado — se usará npm como gestor en la interfaz web.`,
    );
  }

  const skipped = new Set();
  if (INIT) {
    console.log('🧱 --init: primer arranque → instalando dependencias y compilando...\n');
    for (const svc of services) {
      if (!ensureDeps(svc)) skipped.add(svc.name);
    }
    for (const svc of services) {
      if (!skipped.has(svc.name)) buildService(svc);
    }
    console.log('');
  } else {
    console.log(
      'ℹ️  Se montan los servicios ya instalados (primer arranque desde cero: node dev.js --init).\n',
    );
    for (const svc of services) {
      if (!depsInstalled(svc)) {
        console.warn(
          `${C[svc.name]}[${svc.name}]${C.reset} ⚠️  faltan dependencias (${path.join(svc.dir, svc.deps.marker.join('/'))}); se omite. Ejecuta: node dev.js --init`,
        );
        skipped.add(svc.name);
      }
    }
  }

  if (wantDb) {
    const ok = await prepareDatabase({ init: INIT });
    if (!ok) return 1;
  }

  // Limpieza final de cualquier proceso huérfano de este proyecto.
  killStaleServiceProcesses();

  for (const svc of services) {
    if (skipped.has(svc.name)) continue;
    startService(svc);
  }

  await waitForServices(services.filter((s) => !skipped.has(s.name)));
  printSummary(services, wantDb);
  return 0;
}

// ── main ────────────────────────────────────────────────────
(async () => {
  try {
    if (HELP) {
      printHelp();
      return;
    }

    const unknown = unknownFlags();
    if (unknown.length) {
      console.error(`✘ Flag(s) desconocido(s): ${unknown.join(', ')} — no se levanta nada.`);
      console.error('  Usa `node dev.js --help` para ver las opciones.');
      process.exit(1);
    }

    if (STOP) return stopAll();
    if (DB_STOP) process.exit(stopDatabase());
    if (BACKUP_DB) process.exit(await runBackupDb());
    if (RESTORE_DB) process.exit(await runRestoreDb(RESTORE_DB_FILE));
    if (MIGRATE) {
      ensureEnvFiles();
      if (!ensureDocker()) process.exit(1);
      if (!assertLocalDatabase()) process.exit(1);
      process.exit(await runMigrate());
    }

    // `--init` y el montaje normal comparten el mismo camino.
    process.exit(await mount());
  } catch (e) {
    if (e && (e.signal === 'SIGINT' || e.signal === 'SIGTERM')) {
      console.log('\n  Detenido por el usuario.');
      process.exit(0);
    }
    console.error(`✖ ${e && e.message ? e.message : String(e)}`);
    process.exit(1);
  }
})();
