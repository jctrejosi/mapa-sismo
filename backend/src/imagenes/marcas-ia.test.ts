// Ejecutar: npx tsx --test src/imagenes/marcas-ia.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marcasEnArchivo } from './marcas-ia';

const jpeg = (...partes: string[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...partes.map((p) => Buffer.from(p, 'utf8')), Buffer.from([0xff, 0xd9])]);

test('foto sin metadatos: nada', () => {
  assert.deepEqual(marcasEnArchivo(jpeg('JFIF datos de imagen')), { ia: [], c2pa: false });
});

test('IPTC trainedAlgorithmicMedia y nombres de generador en los metadatos', () => {
  const r = marcasEnArchivo(jpeg('<Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType>'));
  assert.deepEqual(r.ia, ['trainedAlgorithmicMedia']);
  assert.deepEqual(marcasEnArchivo(jpeg('Software: DALL·E 3')).ia, ['DALL·E']);
});

test('C2PA solo es informativo (también lo usan cámaras reales)', () => {
  assert.deepEqual(marcasEnArchivo(jpeg('jumb c2pa.manifest')), { ia: [], c2pa: true });
});

test('lee el comentario que deja la app al comprimir', () => {
  const r = marcasEnArchivo(jpeg('\xff\xfeMONITOR-IA:trainedAlgorithmicMedia,c2pa', 'resto'));
  assert.deepEqual(r, { ia: ['trainedAlgorithmicMedia'], c2pa: true });
  // Un comentario con marcas desconocidas no inventa nada
  assert.deepEqual(marcasEnArchivo(jpeg('MONITOR-IA:cualquier cosa')).ia, []);
});
