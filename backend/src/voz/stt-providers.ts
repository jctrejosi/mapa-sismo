/**
 * Proveedores de voz → texto (STT) para el asistente Sísmico.
 *
 * - groq:   Whisper en la nube (API compatible con OpenAI). Rápido; requiere
 *           GROQ_API_KEY.
 * - paimon: Whisper LOCAL (servicio Paimon en Docker). Respaldo sin internet.
 *
 * `transcribir()` prueba los proveedores en orden (VOZ_PROVIDERS, por defecto
 * "groq,paimon") y usa el primero que responda. Si Groq no está configurado o
 * falla (sin red, límite 429, caída, timeout), se pasa a Paimon.
 */

export interface AudioInput {
  buffer: Buffer;
  mimetype: string;
  filename: string;
}

export type ProviderName = 'groq' | 'paimon';

export interface SttResult {
  text: string;
  provider: ProviderName;
  /** Milisegundos que tardó el proveedor que respondió. */
  ms: number;
}

interface SttProvider {
  configured: () => boolean;
  transcribe: (audio: AudioInput) => Promise<string>;
}

export class SttError extends Error {
  readonly attempts: { provider: ProviderName; error: string }[];

  constructor(message: string, attempts: { provider: ProviderName; error: string }[]) {
    super(message);
    this.attempts = attempts;
  }
}

const env = (key: string, fallback = ''): string => (process.env[key] ?? fallback).trim();
const trimSlash = (url: string): string => url.replace(/\/+$/, '');

// ── Groq (nube) ─────────────────────────────────────────────
const GROQ_URL = trimSlash(env('GROQ_API_URL', 'https://api.groq.com/openai/v1'));
const GROQ_MODEL = env('GROQ_STT_MODEL', 'whisper-large-v3-turbo');
const GROQ_TIMEOUT_MS = Number(env('GROQ_TIMEOUT_MS')) || 15_000;

// ── Paimon (local) ──────────────────────────────────────────
// 127.0.0.1 y no "localhost": el backend desactiva la selección automática
// IPv4/IPv6 (ver db/connection.ts) y "localhost" resolvería a ::1.
// En el VPS Paimon corre en su propio contenedor y comparte la red
// `shared_edge`: PAIMON_URL=http://paimon-audio-processing:8000.
const PAIMON_URL = trimSlash(env('PAIMON_URL', 'http://127.0.0.1:8000'));
const PAIMON_MODEL = env('PAIMON_MODEL', 'small');
const PAIMON_TIMEOUT_MS = Number(env('PAIMON_TIMEOUT_MS')) || 60_000;
// Paimon exige `x-api-key` cuando API_AUTH_REQUIRED=1 (es su caso en el VPS).
const PAIMON_API_KEY = env('PAIMON_API_KEY');

function audioForm(audio: AudioInput): FormData {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(audio.buffer)], { type: audio.mimetype || 'audio/wav' });
  form.append('file', blob, audio.filename || 'voz.wav');
  form.append('language', 'es');
  return form;
}

/** POST multipart y devuelve `text`; lanza Error con un mensaje legible si falla. */
async function postForText(
  url: string,
  form: FormData,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<string> {
  const res = await fetch(url, { method: 'POST', body: form, headers, signal: AbortSignal.timeout(timeoutMs) });
  const data = (await res.json().catch(() => null)) as
    | { text?: unknown; detail?: unknown; error?: { message?: unknown } }
    | null;
  if (!res.ok) {
    const detail = data?.error?.message ?? data?.detail;
    throw new Error(typeof detail === 'string' ? `${res.status}: ${detail}` : `respondió con ${res.status}`);
  }
  return typeof data?.text === 'string' ? data.text.trim() : '';
}

const PROVIDERS: Record<ProviderName, SttProvider> = {
  groq: {
    configured: () => env('GROQ_API_KEY') !== '',
    transcribe: audio => {
      const form = audioForm(audio);
      form.append('model', GROQ_MODEL);
      form.append('response_format', 'json');
      form.append('temperature', '0');
      return postForText(`${GROQ_URL}/audio/transcriptions`, form, GROQ_TIMEOUT_MS, {
        Authorization: `Bearer ${env('GROQ_API_KEY')}`,
      });
    },
  },
  paimon: {
    configured: () => PAIMON_URL !== '',
    transcribe: audio => {
      const form = audioForm(audio);
      form.append('model', PAIMON_MODEL);
      form.append('vad', 'true');
      return postForText(
        `${PAIMON_URL}/transcribe`,
        form,
        PAIMON_TIMEOUT_MS,
        PAIMON_API_KEY ? { 'x-api-key': PAIMON_API_KEY } : {},
      );
    },
  },
};

/** Orden de proveedores (VOZ_PROVIDERS="groq,paimon"); ignora nombres desconocidos. */
export function providerOrder(raw = env('VOZ_PROVIDERS', 'groq,paimon')): ProviderName[] {
  const valid = raw
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter((n): n is ProviderName => n in PROVIDERS);
  return valid.length ? [...new Set(valid)] : ['groq', 'paimon'];
}

function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  if (e.name === 'TimeoutError') return 'tiempo de espera agotado';
  const cause = (e as Error & { cause?: { code?: string } }).cause?.code;
  return cause ? `${e.message} (${cause})` : e.message;
}

// ── Estadísticas en memoria (desde que arrancó el backend) ──────────
interface ProviderStats {
  exitos: number;
  fallos: number;
  ms_promedio: number | null;
  ultimo_uso: string | null;
  ultimo_error: string | null;
}

const STATS: Record<ProviderName, ProviderStats> = {
  groq: { exitos: 0, fallos: 0, ms_promedio: null, ultimo_uso: null, ultimo_error: null },
  paimon: { exitos: 0, fallos: 0, ms_promedio: null, ultimo_uso: null, ultimo_error: null },
};

function record(name: ProviderName, ms: number, error?: string): void {
  const prev = STATS[name];
  const now = new Date().toISOString();
  if (error) {
    STATS[name] = { ...prev, fallos: prev.fallos + 1, ultimo_uso: now, ultimo_error: `${now} — ${error}` };
    return;
  }
  const exitos = prev.exitos + 1;
  const promedio = prev.ms_promedio === null ? ms : prev.ms_promedio + (ms - prev.ms_promedio) / exitos;
  STATS[name] = { ...prev, exitos, ms_promedio: Math.round(promedio), ultimo_uso: now };
}

export async function transcribir(
  audio: AudioInput,
  onFallback: (provider: ProviderName, error: string) => void = () => {},
): Promise<SttResult> {
  const attempts: { provider: ProviderName; error: string }[] = [];
  for (const name of providerOrder()) {
    const provider = PROVIDERS[name];
    if (!provider.configured()) continue;
    const started = Date.now();
    try {
      const text = await provider.transcribe(audio);
      const ms = Date.now() - started;
      record(name, ms);
      return { text, provider: name, ms };
    } catch (e) {
      const error = describeError(e);
      record(name, Date.now() - started, error);
      attempts.push({ provider: name, error });
      onFallback(name, error);
    }
  }
  const resumen = attempts.length
    ? attempts.map(a => `${a.provider} (${a.error})`).join('; ')
    : 'ningún proveedor configurado (GROQ_API_KEY o PAIMON_URL)';
  throw new SttError(`No se pudo transcribir el audio: ${resumen}`, attempts);
}

// ── Estado de los proveedores (para /api/voz/estado) ─────────────────
interface ProviderStatus extends ProviderStats {
  configurado: boolean;
  disponible: boolean;
  detalle: string;
  modelo: string;
}

export interface EstadoVoz {
  orden: ProviderName[];
  /** Proveedor que se usará en la próxima frase (el primero disponible según el orden). */
  en_uso: ProviderName | null;
  proveedores: Record<ProviderName, ProviderStatus>;
  comprobado: string;
}

const ESTADO_CACHE_MS = 30_000;
let estadoCache: { at: number; value: EstadoVoz } | null = null;

/** GET corto; devuelve [disponible, detalle legible]. */
async function probe(url: string, headers: Record<string, string> = {}): Promise<[boolean, string]> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(5_000) });
    if (res.ok) return [true, 'responde correctamente'];
    if (res.status === 401 || res.status === 403) return [false, `clave rechazada (${res.status}): revisa GROQ_API_KEY`];
    if (res.status === 429) return [false, 'límite de uso alcanzado (429); se usará el respaldo'];
    return [false, `respondió con ${res.status}`];
  } catch (e) {
    return [false, `no responde: ${describeError(e)}`];
  }
}

/** Comprueba Groq y Paimon (con caché de 30 s para no saturarlos). Nunca expone la clave. */
export async function estadoVoz(): Promise<EstadoVoz> {
  if (estadoCache && Date.now() - estadoCache.at < ESTADO_CACHE_MS) return estadoCache.value;

  const groqConfigurado = PROVIDERS.groq.configured();
  const [groqOk, groqDetalle] = groqConfigurado
    ? await probe(`${GROQ_URL}/models`, { Authorization: `Bearer ${env('GROQ_API_KEY')}` })
    : [false, 'sin clave: añade GROQ_API_KEY en backend/.env y reinicia el backend'];
  const [paimonOk, paimonDetalle] = await probe(`${PAIMON_URL}/health`);

  const orden = providerOrder();
  const disponibles: Record<ProviderName, boolean> = { groq: groqConfigurado && groqOk, paimon: paimonOk };
  const value: EstadoVoz = {
    orden,
    en_uso: orden.find(n => disponibles[n]) ?? null,
    proveedores: {
      groq: { configurado: groqConfigurado, disponible: disponibles.groq, detalle: groqDetalle, modelo: GROQ_MODEL, ...STATS.groq },
      paimon: { configurado: PROVIDERS.paimon.configured(), disponible: paimonOk, detalle: paimonDetalle, modelo: PAIMON_MODEL, ...STATS.paimon },
    },
    comprobado: new Date().toISOString(),
  };
  estadoCache = { at: Date.now(), value };
  return value;
}
