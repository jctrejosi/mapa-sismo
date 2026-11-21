// Ejecutar: npx tsx --test src/common/privacidad.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocultarDatos, ocultarTelefono } from './privacidad';

test('ocultarTelefono deja solo los 2 últimos dígitos', () => {
  assert.equal(ocultarTelefono('300 123 4567'), '*** *** **67');
  assert.equal(ocultarTelefono('+57 300-123-4589'), '*** *** **89');
  assert.equal(ocultarTelefono(''), '');
  assert.equal(ocultarTelefono(null), '');
});

test('oculta el teléfono de quien reporta y del voluntario responsable', () => {
  const r = ocultarDatos([
    { id: 1, telefono_reporta: '3001234567', responsable: { nombre: 'Ana', telefono: '3109998877' } },
    { id: 2, telefono_reportante: '3205554433', nombre_reportante: 'Luis' },
  ]);
  assert.equal(r[0].telefono_reporta, '*** *** **67');
  assert.equal(r[0].responsable.telefono, '*** *** **77');
  assert.equal(r[0].responsable.nombre, 'Ana');
  assert.equal(r[1].telefono_reportante, '*** *** **33');
});

test('oculta los contactos de los sectores', () => {
  const r = ocultarDatos({ id: 9, contactos: [{ nombre: 'Persona que reporta', telefono: '3001112233' }] });
  assert.equal(r.contactos[0].telefono, '*** *** **33');
});

test('deja públicos los teléfonos de ofrecimientos y puntos de apoyo', () => {
  const r = ocultarDatos({ telefono_ofrece: '3001234567', telefono: '6068781234', nombre: 'Punto Cruz Roja' });
  assert.equal(r.telefono_ofrece, '3001234567');
  assert.equal(r.telefono, '6068781234');
});

test('buscador: oculta necesidades, mascotas y daños; no ofrecimientos ni puntos', () => {
  const r = ocultarDatos([
    { tipo: 'necesidad', tabla: 'necesidades', telefono: '3001234567' },
    { tipo: 'dano', tabla: 'reportes_danos', telefono: '3001234568' },
    { tipo: 'ofrecimiento', tabla: 'ofrecimientos', telefono: '3001234569' },
    { tipo: 'punto', tabla: 'puntos_apoyo', telefono: '3001234560' },
  ]);
  assert.deepEqual(r.map((x) => x.telefono), ['*** *** **67', '*** *** **68', '3001234569', '3001234560']);
});

test('voluntarios: con todoTelefono oculta la clave telefono', () => {
  const r = ocultarDatos([{ nombre: 'Pedro', telefono: '3157778899' }], true);
  assert.equal(r[0].telefono, '*** *** **99');
});

test('no modifica el objeto original', () => {
  const o = { telefono_reporta: '3001234567' };
  ocultarDatos(o);
  assert.equal(o.telefono_reporta, '3001234567');
});
