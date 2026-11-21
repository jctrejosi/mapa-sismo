// Ejecutar: npx tsx --test "src/terminos.test.ts" (desde interfaz web movile/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aceptoVigente, leerAceptacion, registrarAceptacion, VERSION_TERMINOS } from './terminos'

/** Almacén en memoria con la misma forma que localStorage. */
function almacen(inicial: Record<string, string> = {}) {
  const datos = new Map(Object.entries(inicial))
  return {
    datos,
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => { datos.set(k, v) },
  }
}

test('al empezar nadie ha aceptado', () => {
  const a = almacen()
  assert.equal(leerAceptacion(a), null)
  assert.equal(aceptoVigente(a), false)
})

test('al aceptar queda guardada la versión y la fecha, y deja de pedirse', () => {
  const a = almacen()
  const registro = registrarAceptacion(a, new Date('2026-11-21T15:30:00.000Z'))
  assert.deepEqual(registro, { version: VERSION_TERMINOS, aceptadoEn: '2026-11-21T15:30:00.000Z' })
  assert.deepEqual(leerAceptacion(a), registro)
  assert.equal(aceptoVigente(a), true)
})

test('si cambian los términos (versión distinta), se vuelve a pedir la aceptación', () => {
  const a = almacen({ cr_terminos: JSON.stringify({ version: '2025-01-01', aceptadoEn: '2025-01-01T00:00:00.000Z' }) })
  assert.equal(aceptoVigente(a), false)
})

test('un valor guardado corrupto se ignora sin romper la app', () => {
  assert.equal(aceptoVigente(almacen({ cr_terminos: '{no es json' })), false)
  assert.equal(aceptoVigente(almacen({ cr_terminos: JSON.stringify({ version: 5 }) })), false)
  assert.equal(aceptoVigente(almacen({ cr_terminos: 'null' })), false)
})

test('si el almacenamiento está bloqueado (modo privado) no lanza ni da por aceptado', () => {
  const bloqueado = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') } }
  assert.equal(leerAceptacion(bloqueado), null)
  assert.equal(aceptoVigente(bloqueado), false)
  assert.doesNotThrow(() => registrarAceptacion(bloqueado))
})
