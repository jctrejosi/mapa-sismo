// Ejecutar (desde backend/): npx tsx --test "../interfaz web/src/voice/wakeWord.test.ts"
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectLocalCommand, detectWakeWord, isEchoOf } from './wakeWord'

test('«detente» detiene a Sísmico y apaga el micrófono, con o sin relleno', () => {
  for (const frase of ['Detente.', '¡Detente!', 'Sísmico, detente', 'Detente, Sísmico, por favor', 'Detente ya',
    'Detén', 'Deténgase', 'De tente', 'Detente, detente']) {
    assert.equal(detectLocalCommand(frase), 'detener', frase)
  }
})

test('«detente» se reconoce aunque la transcripción traiga restos de lo que Sísmico decía', () => {
  // Al interrumpirlo, la grabación puede incluir el final de su frase.
  assert.equal(detectLocalCommand('puedes ver los puntos de apoyo en la sección. Detente.'), 'detener')
})

test('otras formas del verbo no apagan el micrófono (son parte de un mensaje normal)', () => {
  for (const frase of ['El carro no se detiene', 'Lo detuvieron en la esquina', 'Hay que detener el agua']) {
    assert.notEqual(detectLocalCommand(frase), 'detener', frase)
  }
})

test('«para», «silencio» o «espera» solo interrumpen y Sísmico sigue escuchando', () => {
  for (const frase of ['Para', 'Silencio, por favor', 'Espera', 'Sísmico, cállate']) {
    assert.equal(detectLocalCommand(frase), 'callar', frase)
  }
})

test('las demás órdenes locales siguen igual', () => {
  assert.equal(detectLocalCommand('Apaga el micrófono'), 'apagar_voz')
  assert.equal(detectLocalCommand('Repite por favor'), 'repetir')
  assert.equal(detectLocalCommand('Cierra el chat'), 'cerrar')
  assert.equal(detectLocalCommand('Necesito cerrar la llave del gas de la casa'), null)
})

test('palabra de activación y filtro de eco', () => {
  assert.deepEqual(detectWakeWord('Ayuda'), { detected: true, hasRequest: false })
  assert.deepEqual(detectWakeWord('Ayuda, necesito agua potable'), { detected: true, hasRequest: true })
  assert.equal(isEchoOf('los puntos de apoyo de la ciudad', 'Estos son los puntos de apoyo de la ciudad'), true)
  assert.equal(isEchoOf('detente', 'Estos son los puntos de apoyo'), false)
})
