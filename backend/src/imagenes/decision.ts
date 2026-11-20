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

/**
 * Combina las dos señales. La foto repetida no necesita internet; el análisis
 * de Groq puede faltar (sin conexión o sin claves) y entonces se reintenta.
 */
export function decidir(
  analisis: AnalisisGroq | null,
  repetida: FotoRepetida | null,
  errorGroq: string | null,
  ahora = new Date(),
): VerificacionImagen {
  const motivos: string[] = [];
  if (repetida) motivos.push(`La misma foto ya se usó en ${NOMBRE_TABLA[repetida.tabla]} #${repetida.id}`);

  if (!analisis) {
    if (!repetida) motivos.push(`Falta el análisis automático: ${errorGroq ?? 'verificador no configurado'}`);
    return {
      estado: repetida ? 'sospechosa' : 'sin_verificar',
      puntaje: repetida ? 0.1 : null,
      tipo_imagen: null,
      motivos,
      repetida_de: repetida,
      modelo: null,
      verificado_en: ahora.toISOString(),
    };
  }

  motivos.push(...analisis.motivos);
  const sospechosa =
    !!repetida || analisis.tipo_imagen !== 'foto_real' || !analisis.coherente || analisis.confianza < CONFIANZA_MINIMA;
  return {
    estado: sospechosa ? 'sospechosa' : 'verificada',
    puntaje: repetida ? Math.min(analisis.confianza, 0.1) : analisis.confianza,
    tipo_imagen: analisis.tipo_imagen,
    motivos,
    repetida_de: repetida,
    modelo: analisis.modelo,
    verificado_en: ahora.toISOString(),
  };
}
