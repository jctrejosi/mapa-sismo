// Ejecutar: npx tsx --test "src/services/notificationText.test.ts" (desde interfaz web movile/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notificationId, shouldNotifyOutsideApp, systemBody, systemTitle } from './notificationText'

test('cada tipo de evento tiene un título claro y los desconocidos usan el nombre de la app', () => {
  assert.equal(systemTitle('co2_alerta'), 'Alerta de CO₂')
  assert.equal(systemTitle('necesidad'), 'Nueva solicitud de ayuda')
  assert.equal(systemTitle('dano'), 'Nuevo reporte de daño')
  assert.equal(systemTitle('algo_nuevo'), 'Monitor sísmico')
})

test('el cuerpo antepone la ciudad cuando existe y recorta los mensajes muy largos', () => {
  assert.equal(systemBody({ mensaje: 'Hay agua en el acopio', ciudad: 'Manizales' }), 'Manizales: Hay agua en el acopio')
  assert.equal(systemBody({ mensaje: 'Aviso general', ciudad: null }), 'Aviso general')
  const largo = systemBody({ mensaje: 'x'.repeat(500), ciudad: null })
  assert.equal(largo.length, 200)
  assert.ok(largo.endsWith('…'))
})

test('el aviso de «sin conexión» no se publica en la bandeja del sistema', () => {
  assert.equal(shouldNotifyOutsideApp('offline'), false)
  assert.equal(shouldNotifyOutsideApp('co2_alerta'), true)
  assert.equal(shouldNotifyOutsideApp('necesidad'), true)
})

test('el identificador es un entero de 32 bits estable y distinto para cada notificación', () => {
  const a = notificationId('n-aaa-1')
  assert.equal(a, notificationId('n-aaa-1'))
  assert.notEqual(a, notificationId('n-aaa-2'))
  assert.ok(Number.isInteger(a) && a > 0 && a <= 2147483647)
})
