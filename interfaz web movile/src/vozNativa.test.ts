// Ejecutar: npx tsx --test "interfaz web movile/src/vozNativa.test.ts"
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mensajeErrorVoz, vozDisponible } from './vozNativa'

test('errores del reconocedor (Android, en inglés) se explican en español', () => {
  assert.match(mensajeErrorVoz(new Error('Network error')), /español descargado/)
  assert.match(mensajeErrorVoz(new Error('Missing permission')), /permiso de micrófono/)
  assert.match(mensajeErrorVoz(new Error('No match')), /No te entendí/)
  assert.match(mensajeErrorVoz(new Error('No speech input')), /No te entendí/)
  assert.match(mensajeErrorVoz('raro'), /Escribe tu mensaje/)
})

test('en el navegador no hay voz nativa (el botón no se muestra)', async () => {
  assert.equal(await vozDisponible(), false)
})
