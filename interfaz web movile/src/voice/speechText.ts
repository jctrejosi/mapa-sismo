/**
 * Prepara el texto de una respuesta para leerlo en voz alta.
 *
 * Es puro (sin Capacitor ni navegador) para poder probarlo en Node. Lo usa
 * `speak.ts`, que es quien habla de verdad.
 */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[*_#`>~]/g, '')
    .replace(/https?:\/\/\S+/g, 'el enlace')
    .replace(/\s+/g, ' ')
    .trim()
}
