/**
 * Análisis de la foto de un reporte con un modelo de visión de Groq.
 *
 * Variables de entorno:
 *   GROQ_API_KEYS       una o varias claves separadas por coma (si una se agota, prueba la siguiente)
 *   GROQ_API_KEY        la misma del modo voz de Sísmico; se usa si GROQ_API_KEYS está vacía
 *   GROQ_VISION_MODEL   modelo con visión (por defecto qwen/qwen3.8-27b)
 *
 * Sin claves no se llama a ningún servicio externo. La foto se envía a Groq:
 * tenerlo en cuenta en la política de datos (Ley 1581).
 */

export type TipoImagen =
  | 'foto_real'
  | 'captura_pantalla'
  | 'meme_o_texto'
  | 'imagen_de_internet'
  | 'generada_por_ia'
  | 'otra';

export type AnalisisGroq = {
  tipo_imagen: TipoImagen;
  coherente: boolean;
  confianza: number;
  motivos: string[];
  modelo: string;
};

const TIPOS: TipoImagen[] = ['foto_real', 'captura_pantalla', 'meme_o_texto', 'imagen_de_internet', 'generada_por_ia', 'otra'];

export function groqConfigurado(): boolean {
  return claves().length > 0;
}

function claves(): string[] {
  return (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

function prompt(tipo: string, descripcion: string): string {
  return [
    'Eres un verificador de reportes ciudadanos durante una emergencia por terremoto en Colombia.',
    'Te muestran la foto adjunta a un reporte.',
    `Tipo de reporte: "${tipo}".`,
    `Descripción del ciudadano: "${descripcion.slice(0, 500) || '(sin descripción)'}".`,
    'Responde SOLO un objeto JSON con estas claves:',
    `- "tipo_imagen": uno de ${TIPOS.map((t) => `"${t}"`).join(', ')}`,
    '- "coherente": true si lo que muestra la foto es consistente con el tipo y la descripción del reporte',
    '- "confianza": número de 0 a 1 de que es una foto real tomada en el lugar y coherente con el reporte',
    '- "motivos": lista de 1 a 3 frases cortas en español que expliquen tu evaluación',
    'Sé prudente: sin señales claras de manipulación o incoherencia, no la marques como falsa.',
  ].join('\n');
}

/** Convierte la respuesta del modelo en un análisis válido (o lanza si no se puede). */
export function parseAnalisis(texto: string, modelo: string): AnalisisGroq {
  // Algunos modelos envuelven el JSON en texto o en ```json; se toma el primer objeto.
  const m = /\{[\s\S]*\}/.exec(texto);
  if (!m) throw new Error('Respuesta sin JSON');
  const j = JSON.parse(m[0]) as Record<string, unknown>;
  const tipo = TIPOS.includes(j.tipo_imagen as TipoImagen) ? (j.tipo_imagen as TipoImagen) : 'otra';
  const conf = Math.max(0, Math.min(1, Number(j.confianza)));
  return {
    tipo_imagen: tipo,
    coherente: j.coherente === true,
    confianza: Number.isFinite(conf) ? Math.round(conf * 100) / 100 : 0,
    motivos: (Array.isArray(j.motivos) ? j.motivos : []).map(String).filter(Boolean).slice(0, 3),
    modelo,
  };
}

/** Analiza una imagen (data URL) con Groq. Lanza si no hay claves o ninguna responde. */
export async function analizarConGroq(dataUrl: string, tipo: string, descripcion: string): Promise<AnalisisGroq> {
  const modelo = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
  let ultimoError = 'Sin claves de Groq';
  for (const clave of claves()) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelo,
          temperature: 0,
          max_tokens: 400,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt(tipo, descripcion) },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });
      const body = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        error?: { message?: string };
      };
      if (!res.ok) {
        ultimoError = `Groq ${res.status}: ${body.error?.message ?? ''}`;
        if (res.status === 401 || res.status === 429) continue; // clave inválida o agotada: probar otra
        throw new Error(ultimoError);
      }
      return parseAnalisis(body.choices?.[0]?.message?.content ?? '', modelo);
    } catch (e) {
      ultimoError = (e as Error).message;
    }
  }
  throw new Error(ultimoError);
}
