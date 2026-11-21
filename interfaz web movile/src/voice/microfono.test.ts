// Ejecutar: npx tsx --test "src/voice/microfono.test.ts" (desde interfaz web movile/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mensajeErrorMicrofono, probarMicrofono } from './microfono'

function simularNavegador(mediaDevices: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices }, configurable: true })
}

test('permiso denegado explica dónde activarlo en los ajustes del teléfono', () => {
  for (const nombre of ['NotAllowedError', 'SecurityError']) {
    const m = mensajeErrorMicrofono(nombre)
    assert.match(m, /Ajustes/)
    assert.match(m, /Micrófono/)
  }
})

test('cada causa distinta tiene su propio mensaje', () => {
  assert.match(mensajeErrorMicrofono('NotFoundError'), /No encuentro un micrófono/)
  assert.match(mensajeErrorMicrofono('OverconstrainedError'), /No encuentro un micrófono/)
  assert.match(mensajeErrorMicrofono('NotReadableError'), /ocupado por otra app/)
  assert.match(mensajeErrorMicrofono('AbortError'), /ocupado por otra app/)
  assert.match(mensajeErrorMicrofono('algo-raro'), /No pude abrir el micrófono/)
  assert.match(mensajeErrorMicrofono(undefined), /No pude abrir el micrófono/)
})

test('si el micrófono abre, el sondeo lo suelta enseguida y devuelve ok', async () => {
  let detenidas = 0
  simularNavegador({ getUserMedia: async () => ({ getTracks: () => [{ stop: () => { detenidas++ } }, { stop: () => { detenidas++ } }] }) })
  const r = await probarMicrofono()
  assert.deepEqual(r, { ok: true })
  assert.equal(detenidas, 2)
})

test('si el sistema deniega el micrófono, devuelve el mensaje de permiso', async () => {
  simularNavegador({ getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }) } })
  const r = await probarMicrofono()
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.mensaje, /Ajustes/)
})

test('sin API de micrófono en el WebView, lo dice en lugar de fallar', async () => {
  simularNavegador(undefined)
  const r = await probarMicrofono()
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.mensaje, /No pude abrir el micrófono/)
})
