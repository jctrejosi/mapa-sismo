/**
 * Proveedores de voz → texto (STT) para el asistente Anay.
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
const PAIMON_URL = trimSlash(env('PAIMON_URL', 'http://127.0.0.1:8000'));
const PAIMON_MODEL = env('PAIMON_MODEL', 'small');
const PAIMON_TIMEOUT_MS = Number(env('PAIMON_TIMEOUT_MS')) || 60_000;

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
      return postForText(`${PAIMON_URL}/transcribe`, form, PAIMON_TIMEOUT_MS);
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

export async function transcribir(
  audio: AudioInput,
  onFallback: (provider: ProviderName, error: string) => void = () => {},
): Promise<SttResult> {
  const attempts: { provider: ProviderName; error: string }[] = [];
  for (const name of providerOrder()) {
    const provider = PROVIDERS[name];
    if (!provider.configured()) continue;
    try {
      return { text: await provider.transcribe(audio), provider: name };
    } catch (e) {
      const error = describeError(e);
      attempts.push({ provider: name, error });
      onFallback(name, error);
    }
  }
  const resumen = attempts.length
    ? attempts.map(a => `${a.provider} (${a.error})`).join('; ')
    : 'ningún proveedor configurado (GROQ_API_KEY o PAIMON_URL)';
  throw new SttError(`No se pudo transcribir el audio: ${resumen}`, attempts);
}
