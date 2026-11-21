// Ejecutar: npx tsx --test "src/voice/speechText.test.ts" (desde interfaz web movile/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanForSpeech } from './speechText'

test('quita emojis y marcas de formato que la voz leería mal', () => {
  assert.equal(cleanForSpeech('¡Hola! 😊 Soy **Sísmico**'), '¡Hola! Soy Sísmico')
  assert.equal(cleanForSpeech('# Aviso\n> importante'), 'Aviso importante')
  assert.equal(cleanForSpeech('usa `código` aquí'), 'usa código aquí')
})

test('los enlaces se leen como «el enlace» y no letra por letra', () => {
  assert.equal(cleanForSpeech('Mira https://monitor-sismico.jcti.xyz/apk ahora'), 'Mira el enlace ahora')
})

test('junta los espacios y saltos de línea en una sola línea', () => {
  assert.equal(cleanForSpeech('uno\n\n  dos   tres'), 'uno dos tres')
})

test('si solo había emojis o marcas, no queda nada que leer', () => {
  assert.equal(cleanForSpeech('😊🙏'), '')
  assert.equal(cleanForSpeech('  ***  '), '')
})

test('conserva tildes, eñes y signos de pregunta', () => {
  assert.equal(cleanForSpeech('¿Cuántos niños están aquí?'), '¿Cuántos niños están aquí?')
})
