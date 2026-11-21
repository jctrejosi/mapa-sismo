// Ejecutar: npx tsx --test "interfaz web/src/offline.test.ts" (desde backend/ o con tsx instalado)
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mem = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) },
}

const off = await import('./offline')

test('la cola guarda en orden y el sector recibe id temporal negativo', () => {
  mem.clear()
  const temp = off.encolar('sector', { nombre: 'Calle 1' })!
  off.encolar('necesidad', { sector_id: temp, tipo: 'Agua' })
  assert.ok(temp < 0)
  assert.deepEqual(off.pendientes().map(p => p.tipo), ['sector', 'necesidad'])
})

test('idReal traduce el id temporal tras crear el sector y se limpia al vaciar la cola', () => {
  mem.clear()
  const temp = off.encolar('sector', {})!
  const [s] = off.pendientes()
  assert.equal(off.idReal(temp), temp)
  off.resolverId(temp, 42)
  assert.equal(off.idReal(temp), 42)
  assert.equal(off.idReal(7), 7)
  off.quitar(s.id)
  assert.equal(off.pendientes().length, 0)
  assert.equal(off.idReal(temp), temp)
})

test('esSinRed distingue la falta de red de un rechazo del servidor', () => {
  assert.equal(off.esSinRed({ status: 0, message: 'No se pudo conectar con el servidor' }), true)
  assert.equal(off.esSinRed({ status: 503, message: 'Sin conexión' }), true) // respuesta del service worker
  assert.equal(off.esSinRed({ status: 400, message: 'Falta el teléfono' }), false)
  assert.equal(off.esSinRed(null), false)
})

test('datos guardados se recuperan', () => {
  mem.clear()
  assert.equal(off.leerDatos(), null)
  off.guardarDatos({ sectores: [{ id: 1 }] })
  assert.deepEqual(off.leerDatos(), { sectores: [{ id: 1 }] })
})
