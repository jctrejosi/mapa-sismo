// Ejecutar: npx tsx --test "src/cercania.test.ts" (desde interfaz web movile/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cambioSignificativo,
  destinosParaRutas,
  distanciaMetros,
  formatearDistancia,
  formatearDuracion,
  mejorarConRutas,
  ordenarPorCercania,
} from './cercania'

// Coordenadas inventadas en Manizales (no son de nadie).
const ORIGEN = { lat: 5.0669, lng: -75.5166 }
const CERCA = { lat: 5.0679, lng: -75.5166 } // ~111 m al norte
const MEDIA = { lat: 5.0769, lng: -75.5166 } // ~1,1 km al norte
const LEJOS = { lat: 5.1669, lng: -75.5166 } // ~11 km al norte

test('distancia en línea recta: 0,001° de latitud son unos 111 m', () => {
  assert.ok(Math.abs(distanciaMetros(ORIGEN, CERCA) - 111.2) < 1)
  assert.ok(Math.abs(distanciaMetros({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 111195) < 50)
  assert.equal(distanciaMetros(ORIGEN, ORIGEN), 0)
  assert.equal(distanciaMetros(ORIGEN, CERCA), distanciaMetros(CERCA, ORIGEN))
})

test('ordena del más cercano al más lejano', () => {
  const items = [{ id: 'lejos', p: LEJOS }, { id: 'cerca', p: CERCA }, { id: 'media', p: MEDIA }]
  const r = ordenarPorCercania(items, ORIGEN, i => i.p)
  assert.deepEqual(r.map(x => x.item.id), ['cerca', 'media', 'lejos'])
  assert.ok(r.every(x => x.metros !== null && x.segundos === null && x.porCalles === false))
})

test('lo que no tiene posición va al final, sin perder su orden, y sin distancia', () => {
  const items = [{ id: 'a', p: null }, { id: 'b', p: MEDIA }, { id: 'c', p: null }, { id: 'd', p: CERCA }]
  const r = ordenarPorCercania(items, ORIGEN, i => i.p)
  assert.deepEqual(r.map(x => x.item.id), ['d', 'b', 'a', 'c'])
  assert.equal(r[2].metros, null)
})

test('una posición con valores no válidos (NaN) se trata como sin posición', () => {
  const items = [{ id: 'rota', p: { lat: Number.NaN, lng: 1 } }, { id: 'ok', p: CERCA }]
  const r = ordenarPorCercania(items, ORIGEN, i => i.p)
  assert.deepEqual(r.map(x => x.item.id), ['ok', 'rota'])
})

test('no modifica la lista original', () => {
  const items = [{ id: 'lejos', p: LEJOS }, { id: 'cerca', p: CERCA }]
  ordenarPorCercania(items, ORIGEN, i => i.p)
  assert.deepEqual(items.map(i => i.id), ['lejos', 'cerca'])
})

test('destinos para consultar rutas: los primeros N, sin repetir el mismo lugar', () => {
  const items = [
    { id: 1, sector: 10, p: CERCA }, { id: 2, sector: 10, p: CERCA }, // mismo sector
    { id: 3, sector: 20, p: MEDIA }, { id: 4, sector: 30, p: LEJOS },
  ]
  const ord = ordenarPorCercania(items, ORIGEN, i => i.p)
  const d = destinosParaRutas(ord, 2, i => i.p, i => i.sector)
  assert.deepEqual(d, [{ id: 10, lat: CERCA.lat, lng: CERCA.lng }, { id: 20, lat: MEDIA.lat, lng: MEDIA.lng }])
})

test('con las rutas por calles, se reordena por tiempo y se marca porCalles', () => {
  // Por línea recta A < B < C, pero por calles B es más rápido que A (A está tras un cerro).
  const items = [{ id: 'A', sector: 1, p: CERCA }, { id: 'B', sector: 2, p: MEDIA }, { id: 'C', sector: 3, p: LEJOS }]
  const ord = ordenarPorCercania(items, ORIGEN, i => i.p)
  const mejor = mejorarConRutas(ord, [
    { id: 1, metros: 1800, segundos: 600 },
    { id: 2, metros: 1500, segundos: 240 },
    { id: 3, metros: 14000, segundos: 1500 },
  ], i => i.sector)
  assert.deepEqual(mejor.map(x => x.item.id), ['B', 'A', 'C'])
  assert.deepEqual(mejor.map(x => x.metros), [1500, 1800, 14000])
  assert.ok(mejor.every(x => x.porCalles))
})

test('si OSRM no encuentra ruta (null), ese elemento conserva su distancia en línea recta y va después', () => {
  const items = [{ id: 'A', sector: 1, p: CERCA }, { id: 'B', sector: 2, p: MEDIA }]
  const ord = ordenarPorCercania(items, ORIGEN, i => i.p)
  const mejor = mejorarConRutas(ord, [{ id: 1, metros: null, segundos: null }, { id: 2, metros: 1500, segundos: 240 }], i => i.sector)
  assert.deepEqual(mejor.map(x => x.item.id), ['B', 'A'])
  assert.equal(mejor[1].porCalles, false)
  assert.ok(mejor[1].metros !== null && Math.abs(mejor[1].metros - 111.2) < 1)
})

test('sin resultados de rutas, el orden no cambia', () => {
  const items = [{ id: 'A', sector: 1, p: CERCA }, { id: 'B', sector: 2, p: MEDIA }]
  const ord = ordenarPorCercania(items, ORIGEN, i => i.p)
  assert.deepEqual(mejorarConRutas(ord, [], i => i.sector).map(x => x.item.id), ['A', 'B'])
})

test('formato de distancia en español: metros, kilómetros con coma decimal', () => {
  assert.equal(formatearDistancia(0), '0 m')
  assert.equal(formatearDistancia(87), '90 m')
  assert.equal(formatearDistancia(850), '850 m')
  assert.equal(formatearDistancia(1234), '1,2 km')
  assert.equal(formatearDistancia(9999), '10 km')
  assert.equal(formatearDistancia(12480), '12 km')
})

test('el GPS solo actualiza la posición si hubo un cambio que vale la pena', () => {
  const movida = (m: number) => ({ lat: ORIGEN.lat + m / 111195, lng: ORIGEN.lng }) // m metros al norte
  // La primera posición siempre cuenta.
  assert.equal(cambioSignificativo(null, ORIGEN, 0, false), true)
  // Un temblor de 3 m no cuenta; 25 m después de 6 s sí.
  assert.equal(cambioSignificativo(ORIGEN, movida(3), 6000, false), false)
  assert.equal(cambioSignificativo(ORIGEN, movida(25), 6000, false), true)
  // Un movimiento grande pero demasiado seguido (menos de 5 s) espera.
  assert.equal(cambioSignificativo(ORIGEN, movida(200), 2000, false), false)
  // Aunque no se mueva, se refresca cada minuto (por si cambió la precisión).
  assert.equal(cambioSignificativo(ORIGEN, movida(1), 61000, false), true)
  // En modo ahorro: umbrales mayores (50 m y 30 s).
  assert.equal(cambioSignificativo(ORIGEN, movida(25), 10000, true), false)
  assert.equal(cambioSignificativo(ORIGEN, movida(80), 20000, true), false)
  assert.equal(cambioSignificativo(ORIGEN, movida(80), 31000, true), true)
})

test('formato de duración: minutos, y horas con minutos', () => {
  assert.equal(formatearDuracion(20), '1 min')
  assert.equal(formatearDuracion(360), '6 min')
  assert.equal(formatearDuracion(3600), '1 h')
  assert.equal(formatearDuracion(3900), '1 h 5 min')
})
