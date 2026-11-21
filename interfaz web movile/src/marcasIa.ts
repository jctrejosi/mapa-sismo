/**
 * Marcas de imagen generada con IA en el archivo ORIGINAL (metadatos IPTC/XMP y
 * C2PA). compressImage redibuja la foto en un canvas y eso borra los metadatos,
 * así que se buscan antes y se dejan en un comentario del JPEG comprimido; el
 * backend los lee al verificar la foto (backend/src/imagenes/marcas-ia.ts usa
 * la misma lista).
 */
const MARCAS = [
  'trainedAlgorithmicMedia',
  'Made with Google AI',
  'Midjourney',
  'DALL-E',
  'DALLÂ·E',
  'Adobe Firefly',
  'Stable Diffusion',
  'NovelAI',
  'c2pa',
]
const PREFIJO = 'MONITOR-IA:'

export async function marcasDelArchivo(file: File): Promise<string[]> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let texto = ''
  for (let i = 0; i < bytes.length; i += 0x8000) texto += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return MARCAS.filter(m => texto.includes(m))
}

/** Inserta un comentario JPEG (segmento COM) justo después del inicio del archivo. */
export function conMarcas(dataUrl: string, marcas: string[]): string {
  if (!marcas.length) return dataUrl
  const [cabecera, b64] = dataUrl.split(',')
  const bin = atob(b64)
  if (bin.charCodeAt(0) !== 0xff || bin.charCodeAt(1) !== 0xd8) return dataUrl
  const texto = (PREFIJO + marcas.join(',')).slice(0, 250)
  const largo = texto.length + 2
  const segmento = '\xff\xfe' + String.fromCharCode(largo >> 8, largo & 0xff) + texto
  return `${cabecera},${btoa(bin.slice(0, 2) + segmento + bin.slice(2))}`
}
