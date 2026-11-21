import type { AnalisisGroq, TipoImagen } from './groq';

export type FotoRepetida = { tabla: 'necesidades' | 'reportes_danos'; id: number };

export type VerificacionImagen = {
  /** verificada: sin señales de problema · sospechosa: revisar · sin_verificar: falta el análisis de Groq */
  estado: 'verificada' | 'sospechosa' | 'sin_verificar';
  /** Confianza (0 a 1) de que es una foto real del lugar y coherente con el reporte. */
  puntaje: number | null;
  tipo_imagen: TipoImagen | null;
  motivos: string[];
  repetida_de: FotoRepetida | null;
  modelo: string | null;
  verificado_en: string;
};

const NOMBRE_TABLA = { necesidades: 'la necesidad', reportes_danos: 'el reporte de daños' };
export const CONFIANZA_MINIMA = 0.5;

export type MarcasArchivo = { ia: string[]; c2pa: boolean };
const SIN_MARCAS: MarcasArchivo = { ia: [], c2pa: false };

/**
 * Combina las señales. La foto repetida y las marcas de IA del archivo no
 * necesitan internet; el análisis de Groq puede faltar (sin conexión o sin
 * claves) y entonces se reintenta.
 */
export function decidir(
  analisis: AnalisisGroq | null,
  repetida: FotoRepetida | null,
  errorGroq: string | null,
  marcas: MarcasArchivo = SIN_MARCAS,
  ahora = new Date(),
): VerificacionImagen {
  const motivos: string[] = [];
  const esIa = marcas.ia.length > 0;
  if (esIa) motivos.push(`El archivo original trae marcas de imagen generada con IA: ${marcas.ia.join(', ')}`);
  if (repetida) motivos.push(`La misma foto ya se usó en ${NOMBRE_TABLA[repetida.tabla]} #${repetida.id}`);
  if (marcas.c2pa && !esIa) motivos.push('Trae credenciales de contenido (C2PA): revisar su origen');
  // Una señal determinística (IA o repetida) basta para marcarla, con o sin Groq.
  const alerta = esIa || !!repetida;
  const tope = esIa ? 0.05 : repetida ? 0.1 : 1;

  if (!analisis) {
    if (!alerta) motivos.push(`Falta el análisis automático: ${errorGroq ?? 'verificador no configurado'}`);
    return {
      estado: alerta ? 'sospechosa' : 'sin_verificar',
      puntaje: alerta ? tope : null,
      tipo_imagen: esIa ? 'generada_por_ia' : null,
      motivos,
      repetida_de: repetida,
      modelo: null,
      verificado_en: ahora.toISOString(),
    };
  }

  motivos.push(...analisis.motivos);
  const sospechosa =
    alerta || analisis.tipo_imagen !== 'foto_real' || !analisis.coherente || analisis.confianza < CONFIANZA_MINIMA;
  return {
    estado: sospechosa ? 'sospechosa' : 'verificada',
    puntaje: Math.min(analisis.confianza, tope),
    tipo_imagen: esIa ? 'generada_por_ia' : analisis.tipo_imagen,
    motivos,
    repetida_de: repetida,
    modelo: analisis.modelo,
    verificado_en: ahora.toISOString(),
  };
}
