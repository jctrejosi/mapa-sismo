// Ejecutar: npx tsx --test src/duplicados/puntaje.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanciaM, mejorDuplicado, puntajeDuplicado, similitudTexto, type ReporteComparable } from './puntaje';

const UMBRAL = 0.6;
const base: ReporteComparable = {
  id: 1,
  tipo: 'Comida y agua',
  texto: 'Se nos acabó el agua potable, somos 5 personas',
  telefono: '300 123 4567',
  sectorId: 10,
  lat: 5.0703,
  lng: -75.5138,
};

test('similitud de texto tolera tildes, mayúsculas y errores de tipeo', () => {
  assert.equal(similitudTexto('Se nos acabó el AGUA', 'se nos acabo el agua'), 1);
  assert.ok(similitudTexto('se nos acabo el agua potable', 'se nos acabo el agua potabe') > 0.7);
  assert.ok(similitudTexto('se nos acabo el agua', 'necesitamos medicamentos para la tos') < 0.2);
  assert.equal(similitudTexto('', 'algo'), 0);
});

test('distancia en metros', () => {
  assert.equal(Math.round(distanciaM(5.0703, -75.5138, 5.0703, -75.5138)), 0);
  const d = distanciaM(5.0703, -75.5138, 5.0712, -75.5138); // ~100 m al norte
  assert.ok(d > 90 && d < 110, String(d));
});

test('mismo teléfono, tipo y sector: duplicado', () => {
  const b = { ...base, id: 2, texto: 'no tenemos agua', telefono: '573001234567' };
  const r = puntajeDuplicado(base, b);
  assert.ok(r.puntaje >= UMBRAL, JSON.stringify(r));
  assert.deepEqual(
    r.senales.map((s) => s.nombre).sort(),
    ['misma_zona', 'mismo_telefono', 'mismo_tipo'],
  );
});

test('otra persona, misma zona y texto casi igual: duplicado', () => {
  const b = { ...base, id: 2, telefono: '310 999 8888', texto: 'se nos acabo el agua potable somos cinco personas' };
  assert.ok(puntajeDuplicado(base, b).puntaje >= UMBRAL);
});

test('misma zona y tipo pero texto distinto y otra persona: no es duplicado', () => {
  const b = { ...base, id: 2, telefono: '310 999 8888', texto: 'una señora mayor necesita agua para sus medicinas' };
  assert.ok(puntajeDuplicado(base, b).puntaje < UMBRAL);
});

test('mismo texto pero lejos y de otro tipo: no es duplicado', () => {
  const b = { ...base, id: 2, telefono: null, tipo: 'Medicamentos', sectorId: 99, lat: 5.1, lng: -75.6 };
  assert.ok(puntajeDuplicado(base, b).puntaje < UMBRAL);
});

test('mismo texto pero otra dirección: casos distintos del mismo barrio', () => {
  const a = { ...base, texto: 'Se nos acabó el agua, somos 3 en Calle 48 # 52-10', telefono: null };
  const b = { ...a, id: 2, texto: 'Se nos acabó el agua, somos 3 en Calle 48 # 10-85' };
  const r = puntajeDuplicado(a, b);
  assert.ok(r.senales.some((s) => s.nombre === 'datos_distintos'), JSON.stringify(r.senales));
  assert.ok(r.puntaje < UMBRAL);
});

test('si uno no da la dirección, no cuenta como contradicción', () => {
  const a = { ...base, texto: 'Necesitamos cobijas, somos 6 en Avenida Santander # 94-62', telefono: null };
  const b = { ...a, id: 2, texto: 'necesitamos cobijas somos 6 en el barrio' };
  assert.ok(!puntajeDuplicado(a, b).senales.some((s) => s.nombre === 'datos_distintos'));
});

test('mejorDuplicado elige el más parecido e ignora el mismo reporte', () => {
  const candidatos = [
    base,
    { ...base, id: 2, telefono: null, texto: 'otra cosa', sectorId: 99, lat: 5.2, lng: -75.7 },
    { ...base, id: 3, telefono: '3001234567', texto: 'no hay agua potable' },
  ];
  assert.equal(mejorDuplicado(base, candidatos, UMBRAL)?.id, 3);
  assert.equal(mejorDuplicado(base, [base], UMBRAL), null);
});
