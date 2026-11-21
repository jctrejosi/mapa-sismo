// Ejecutar: npx tsx --test src/imagenes/decision.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidir } from './decision';
import { parseAnalisis, type AnalisisGroq } from './groq';

const real: AnalisisGroq = { tipo_imagen: 'foto_real', coherente: true, confianza: 0.9, motivos: ['Se ven escombros'], modelo: 'm' };

test('foto real y coherente: verificada', () => {
  const v = decidir(real, null, null);
  assert.equal(v.estado, 'verificada');
  assert.equal(v.puntaje, 0.9);
});

test('captura de pantalla, incoherente o poca confianza: sospechosa', () => {
  assert.equal(decidir({ ...real, tipo_imagen: 'captura_pantalla' }, null, null).estado, 'sospechosa');
  assert.equal(decidir({ ...real, coherente: false }, null, null).estado, 'sospechosa');
  assert.equal(decidir({ ...real, confianza: 0.3 }, null, null).estado, 'sospechosa');
});

test('foto repetida: sospechosa aunque Groq diga que es real, y aunque no haya Groq', () => {
  const rep = { tabla: 'necesidades' as const, id: 7 };
  const a = decidir(real, rep, null);
  assert.equal(a.estado, 'sospechosa');
  assert.match(a.motivos[0], /necesidad #7/);
  assert.equal(decidir(null, rep, 'sin conexión').estado, 'sospechosa');
});

test('marcas de IA en el archivo: sospechosa aunque Groq diga "foto real", y sin Groq también', () => {
  const ia = { ia: ['trainedAlgorithmicMedia'], c2pa: true };
  const a = decidir(real, null, null, ia);
  assert.equal(a.estado, 'sospechosa');
  assert.equal(a.tipo_imagen, 'generada_por_ia');
  assert.equal(a.puntaje, 0.05);
  assert.match(a.motivos[0], /generada con IA/);
  const b = decidir(null, null, 'sin conexión', ia);
  assert.equal(b.estado, 'sospechosa');
});

test('C2PA sin marcas de IA solo agrega un motivo informativo', () => {
  const v = decidir(real, null, null, { ia: [], c2pa: true });
  assert.equal(v.estado, 'verificada');
  assert.ok(v.motivos.some((m) => /C2PA/.test(m)));
});

test('sin Groq y sin repetición: sin_verificar (se reintenta)', () => {
  const v = decidir(null, null, 'fetch failed');
  assert.equal(v.estado, 'sin_verificar');
  assert.equal(v.puntaje, null);
  assert.match(v.motivos[0], /fetch failed/);
});

test('parseAnalisis tolera texto alrededor del JSON y valores fuera de rango', () => {
  const a = parseAnalisis('```json\n{"tipo_imagen":"x","coherente":true,"confianza":7,"motivos":["a","b","c","d"]}\n```', 'm');
  assert.equal(a.tipo_imagen, 'otra');
  assert.equal(a.confianza, 1);
  assert.equal(a.motivos.length, 3);
  assert.throws(() => parseAnalisis('no hay json', 'm'));
});
