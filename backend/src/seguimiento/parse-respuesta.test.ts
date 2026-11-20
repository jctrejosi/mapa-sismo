// Ejecutar: npx tsx --test src/seguimiento/parse-respuesta.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRespuesta } from './seguimiento.module';

test('ignora mayúsculas y tildes', () => {
  for (const t of ['si', 'SI', 'Si', 'Sí', 'SÍ', 'sÍ']) assert.equal(parseRespuesta(t).respuesta, 'si', t);
  for (const t of ['no', 'NO', 'No', 'Nó', 'NÓ']) assert.equal(parseRespuesta(t).respuesta, 'no', t);
});

test('reconoce SÍ y NO con o sin tilde, mayúsculas y signos', () => {
  assert.deepEqual(parseRespuesta('Sí'), { respuesta: 'si', pin: null });
  assert.deepEqual(parseRespuesta('SI!!'), { respuesta: 'si', pin: null });
  assert.deepEqual(parseRespuesta('  no, todavía no'), { respuesta: 'no', pin: null });
  assert.deepEqual(parseRespuesta('¡Ya! gracias'), { respuesta: 'si', pin: null });
});

test('extrae el código de 4 dígitos', () => {
  assert.deepEqual(parseRespuesta('Sí 1517'), { respuesta: 'si', pin: '1517' });
  assert.deepEqual(parseRespuesta('no 0420'), { respuesta: 'no', pin: '0420' });
});

test('ignora mensajes que no son una respuesta', () => {
  assert.equal(parseRespuesta('hola, necesito agua').respuesta, null);
  assert.equal(parseRespuesta('nosotros seguimos sin luz').respuesta, null);
  assert.equal(parseRespuesta('').respuesta, null);
  assert.equal(parseRespuesta(undefined).respuesta, null);
});
