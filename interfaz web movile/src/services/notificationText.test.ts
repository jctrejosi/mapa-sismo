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

test('las alertas de CO₂ (generadas por el sistema) muestran su mensaje con la ciudad', () => {
  const m = 'Alerta CO₂ (11.2% > 10%): Centro Histórico'
  assert.equal(systemBody({ type: 'co2_alerta', mensaje: m, ciudad: 'Manizales' }), `Manizales: ${m}`)
  assert.equal(systemBody({ type: 'co2_alerta', mensaje: m, ciudad: null }), m)
  const largo = systemBody({ type: 'co2_alerta', mensaje: 'x'.repeat(500), ciudad: null })
  assert.equal(largo.length, 200)
  assert.ok(largo.endsWith('…'))
})

test('el texto libre de las personas NUNCA llega a la bandeja del sistema (evita falsas alertas y datos personales)', () => {
  const malicioso = 'EVACUAR YA, llama al 3001234567 cédula 1053000000'
  for (const type of ['necesidad', 'ofrecimiento', 'mascota', 'noticia', 'vivienda', 'dano', 'centro', 'sector', 'tipo_nuevo']) {
    const cuerpo = systemBody({ type, mensaje: malicioso, ciudad: 'Manizales' })
    assert.ok(!cuerpo.includes('EVACUAR'), `${type} filtró texto libre`)
    assert.ok(!/\d{7,}/.test(cuerpo), `${type} filtró un número`)
    assert.ok(cuerpo.startsWith('Manizales: '), `${type} sin ciudad`)
  }
})

test('cada tipo tiene un texto fijo claro, con o sin ciudad', () => {
  assert.equal(systemBody({ type: 'necesidad', mensaje: 'x', ciudad: 'Cali' }), 'Cali: hay una nueva solicitud de ayuda. Ábrela en la app.')
  assert.equal(systemBody({ type: 'dano', mensaje: 'x', ciudad: null }), 'Hay un nuevo reporte de daño. Ábrelo en la app.')
  assert.equal(systemBody({ type: 'tipo_nuevo', mensaje: 'x', ciudad: null }), 'Hay una novedad. Ábrela en la app.')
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
