import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calcularAsimetriaPct,
  calcularF0DesdeNe,
  calcularFbMhz,
  calcularNe,
  clasificarNivelCo2,
  normalizarTramaInput,
} from './co2.module';

test('ecuación (3): frecuencia de barrido f_b = 10 * v_m (1–20 MHz)', () => {
  assert.equal(calcularFbMhz(1.46), 14.6);
  assert.equal(calcularFbMhz(0.5), 5);
  assert.equal(calcularFbMhz(2.0), 20);
});

test('ecuación (1) e inversa: N_e = f_0^2 / 9 y f_0 = sqrt(9 * N_e)', () => {
  assert.equal(calcularNe(12), 16);
  assert.equal(calcularF0DesdeNe(16), 12);
  assert.equal(calcularF0DesdeNe(0), 0);
});

test('ecuación (2) y etapa (614): asimetría A_ne y umbrales (<2 %, 2–10 %, >10 %)', () => {
  const aneAlta = calcularAsimetriaPct(17.3, 23.6);
  assert.equal(aneAlta, 15.4);
  assert.equal(clasificarNivelCo2(aneAlta), 'alta');

  assert.equal(clasificarNivelCo2(10.01), 'alta');
  assert.equal(clasificarNivelCo2(10), 'sin_definir');
  assert.equal(clasificarNivelCo2(2), 'sin_definir');
  assert.equal(clasificarNivelCo2(1.99), 'baja');
  assert.equal(calcularAsimetriaPct(0, 0), 0);
});

test('normalizarTramaInput: JSON estándar de la patente', () => {
  const r = normalizarTramaInput({
    codigo: '100a-MZL-IND',
    muestras_f0_mhz: [12.54, 12.6, 12.59],
    vm_mv: 1.258,
    f_mod_hz: 350,
    origen: 'hardware',
  });
  assert.equal(r.codigo, '100a-MZL-IND');
  assert.deepEqual(r.muestras_f0_mhz, [12.54, 12.6, 12.59]);
  assert.equal(r.vm_mv, 1.258);
  assert.equal(r.f_mod_hz, 350);
  assert.equal(r.origen, 'hardware');
});

test('normalizarTramaInput: JSON con aliases de firmware (device_id, fc, ne1, ne2)', () => {
  const r = normalizarTramaInput({
    device_id: '100f-MZL-NUEVO',
    fc: 12.5,
    ne1: 17.3,
    ne2: 23.6,
    latitude: 5.061,
    longitude: -75.495,
    zone: 1,
  });
  assert.equal(r.codigo, '100f-MZL-NUEVO');
  assert.equal(r.f0_mhz, 12.5);
  assert.equal(r.ne_zona, 17.3);
  assert.equal(r.ne_referencia, 23.6);
  assert.equal(r.lat, 5.061);
  assert.equal(r.lng, -75.495);
  assert.equal(r.zona, 'zona_1');
});

test('normalizarTramaInput: trama CSV posicional (5 columnas con 3 muestras f_0)', () => {
  const r = normalizarTramaInput('100z-MZL-UNAL;12.40;12.45;12.42;360');
  assert.equal(r.codigo, '100z-MZL-UNAL');
  assert.deepEqual(r.muestras_f0_mhz, [12.4, 12.45, 12.42]);
  assert.equal(r.f_mod_hz, 360);
});

test('normalizarTramaInput: trama clave-valor con múltiples muestras y coordenadas', () => {
  const r = normalizarTramaInput('ID=100x-MZL,F0=12.1;12.2;12.15,VM=1.215,LAT=5.06,LNG=-75.50');
  assert.equal(r.codigo, '100x-MZL');
  assert.deepEqual(r.muestras_f0_mhz, [12.1, 12.2, 12.15]);
  assert.equal(r.vm_mv, 1.215);
  assert.equal(r.lat, 5.06);
  assert.equal(r.lng, -75.5);
});
