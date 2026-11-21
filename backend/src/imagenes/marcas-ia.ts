/**
 * Marcas que dejan los generadores de imágenes con IA en el archivo (metadatos
 * IPTC/XMP y C2PA). Son una señal fuerte cuando están, pero se pierden si la
 * imagen pasa por WhatsApp o una captura de pantalla: su ausencia no prueba nada.
 *
 * La app comprime la foto en el navegador (y eso borra los metadatos), así que
 * antes de comprimir las busca en el archivo original y las deja en un
 * comentario JPEG con el prefijo PREFIJO_COMENTARIO. Aquí se leen ambas fuentes.
 */

/** Indican generación con IA (IPTC "trainedAlgorithmicMedia" o el nombre del generador). */
export const MARCAS_IA = [
  'trainedAlgorithmicMedia', // IPTC DigitalSourceType (incluye compositeWithTrainedAlgorithmicMedia)
  'Made with Google AI',
  'Midjourney',
  'DALL-E',
  'DALLÂ·E', // "DALL·E" en UTF-8 leído byte a byte
  'Adobe Firefly',
  'Stable Diffusion',
  'NovelAI',
];
/** C2PA (credenciales de contenido): también lo usan cámaras reales; solo informativo. */
export const MARCA_C2PA = 'c2pa';
export const PREFIJO_COMENTARIO = 'MONITOR-IA:';

/** Marcas presentes en los bytes de la imagen (directas o en el comentario de la app). */
export function marcasEnArchivo(buf: Uint8Array): { ia: string[]; c2pa: boolean } {
  const texto = Buffer.from(buf).toString('latin1');
  const encontradas = new Set(MARCAS_IA.filter((m) => texto.includes(m)));
  let c2pa = texto.includes(MARCA_C2PA);

  const i = texto.indexOf(PREFIJO_COMENTARIO);
  if (i >= 0) {
    const lista = /^[\w ,.·Â-]*/.exec(texto.slice(i + PREFIJO_COMENTARIO.length, i + 300))?.[0] ?? '';
    for (const m of lista.split(',').map((x) => x.trim())) {
      if (m === MARCA_C2PA) c2pa = true;
      else if (MARCAS_IA.includes(m)) encontradas.add(m);
    }
  }
  // Nombre legible para el operador
  const ia = [...encontradas].map((m) => (m.startsWith('DALL') ? 'DALL·E' : m));
  return { ia: [...new Set(ia)], c2pa };
}
