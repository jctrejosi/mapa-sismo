// Ejecutar: npx tsx --test src/rutas/rutas.service.test.ts
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { RutasService } from './rutas.service';

const realFetch = globalThis.fetch;
const realUrl = process.env.OSRM_URL;

// Coordenadas inventadas de Manizales.
const origen = { lat: 5.0669, lng: -75.5166 };
const destinos = [
  { id: 'a', lat: 5.0682, lng: -75.491 },
  { id: 7, lat: 5.07, lng: -75.5 },
];

let urls: string[] = [];

function stubFetch(body: unknown, status = 200) {
  urls = [];
  globalThis.fetch = (async (input: unknown) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

beforeEach(() => {
  process.env.OSRM_URL = 'http://osrm:5000';
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realUrl === undefined) delete process.env.OSRM_URL;
  else process.env.OSRM_URL = realUrl;
});

async function fallo(p: Promise<unknown>): Promise<HttpException> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof HttpException, 'debe ser HttpException');
    return e;
  }
  assert.fail('debía lanzar');
}

const sinCoordenadas = (e: HttpException) => {
  const texto = JSON.stringify(e.getResponse()) + e.message;
  for (const n of ['5.0669', '-75.5166', '5.0682', '-75.491', '5.07', '-75.5']) {
    assert.ok(!texto.includes(n), `el error no debe contener ${n}: ${texto}`);
  }
};

test('caso feliz: mismo orden y valores', async () => {
  stubFetch({
    code: 'Ok',
    durations: [[0, 120.5, 300]],
    distances: [[0, 900.2, 2500]],
  });
  const r = await new RutasService().cercanos({ origen, destinos });
  assert.deepEqual(r, {
    proveedor: 'osrm',
    resultados: [
      { id: 'a', metros: 900.2, segundos: 120.5 },
      { id: 7, metros: 2500, segundos: 300 },
    ],
  });
});

test('la URL lleva el origen primero, sources=0 y annotations', async () => {
  stubFetch({ code: 'Ok', durations: [[0, 1, 2]], distances: [[0, 1, 2]] });
  await new RutasService().cercanos({ origen, destinos });
  assert.equal(urls.length, 1);
  assert.equal(
    urls[0],
    'http://osrm:5000/table/v1/car/-75.5166,5.0669;-75.491,5.0682;-75.5,5.07?sources=0&annotations=duration,distance',
  );
});

test('quita la barra final de OSRM_URL', async () => {
  process.env.OSRM_URL = 'http://osrm:5000/';
  stubFetch({ code: 'Ok', durations: [[0, 1, 2]], distances: [[0, 1, 2]] });
  await new RutasService().cercanos({ origen, destinos });
  assert.ok(urls[0].startsWith('http://osrm:5000/table/v1/car/'));
});

test('destinos sin ruta devuelven null', async () => {
  stubFetch({ code: 'Ok', durations: [[0, null, 300]], distances: [[0, null, 2500]] });
  const r = await new RutasService().cercanos({ origen, destinos });
  assert.deepEqual(r.resultados, [
    { id: 'a', metros: null, segundos: null },
    { id: 7, metros: 2500, segundos: 300 },
  ]);
});

test('code distinto de Ok: todo null, sin error', async () => {
  stubFetch({ code: 'NoSegment', message: 'x' });
  const r = await new RutasService().cercanos({ origen, destinos });
  assert.deepEqual(r.resultados, [
    { id: 'a', metros: null, segundos: null },
    { id: 7, metros: null, segundos: null },
  ]);
});

test('OSRM_URL sin configurar: 503', async () => {
  delete process.env.OSRM_URL;
  stubFetch({});
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  assert.equal(e.getStatus(), 503);
  assert.equal(urls.length, 0);
  sinCoordenadas(e);
});

test('OSRM_URL vacía: 503', async () => {
  process.env.OSRM_URL = '  ';
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  assert.equal(e.getStatus(), 503);
});

test('OSRM caído (error de red): 503 sin coordenadas', async () => {
  globalThis.fetch = (async (input: unknown) => {
    throw new TypeError(`fetch failed ${String(input)}`);
  }) as typeof fetch;
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  assert.equal(e.getStatus(), 503);
  sinCoordenadas(e);
});

test('OSRM responde HTTP 500: 503', async () => {
  stubFetch({ code: 'Error' }, 500);
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  assert.equal(e.getStatus(), 503);
  sinCoordenadas(e);
});

test('timeout de 3 s: aborta la petición y responde 503', async () => {
  let recibioSenal = false;
  globalThis.fetch = ((_: unknown, init?: RequestInit) =>
    new Promise((_res, rej) => {
      recibioSenal = !!init?.signal;
      init?.signal?.addEventListener('abort', () => rej(init.signal!.reason));
    })) as typeof fetch;
  const t0 = Date.now();
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  const ms = Date.now() - t0;
  assert.ok(recibioSenal);
  assert.ok(ms >= 2900 && ms < 4500, `tardó ${ms} ms`);
  assert.equal(e.getStatus(), 503);
  sinCoordenadas(e);
});

test('respuesta de OSRM malformada: 503', async () => {
  stubFetch({ code: 'Ok', durations: [[0]], distances: [[0]] });
  const e = await fallo(new RutasService().cercanos({ origen, destinos }));
  assert.equal(e.getStatus(), 503);
});

const casosInvalidos: Array<[string, unknown]> = [
  ['cuerpo vacío', undefined],
  ['origen fuera de Colombia (lat)', { origen: { lat: 40, lng: -75.5 }, destinos }],
  ['origen fuera de Colombia (lng)', { origen: { lat: 5, lng: 10 }, destinos }],
  ['coordenada no finita', { origen: { lat: NaN, lng: -75.5 }, destinos }],
  ['coordenada string', { origen: { lat: '5', lng: -75.5 }, destinos }],
  ['destino fuera de rango', { origen, destinos: [{ id: 1, lat: 5, lng: -10 }] }],
  ['destino con Infinity', { origen, destinos: [{ id: 1, lat: Infinity, lng: -75 }] }],
  ['cero destinos', { origen, destinos: [] }],
  ['destinos no es arreglo', { origen, destinos: 'x' }],
  [
    '26 destinos',
    { origen, destinos: Array.from({ length: 26 }, (_, i) => ({ id: i, lat: 5.06, lng: -75.5 })) },
  ],
  [
    'ids repetidos',
    {
      origen,
      destinos: [
        { id: 1, lat: 5.06, lng: -75.5 },
        { id: 1, lat: 5.07, lng: -75.5 },
      ],
    },
  ],
  ['id inválido', { origen, destinos: [{ id: {}, lat: 5.06, lng: -75.5 }] }],
];

for (const [nombre, body] of casosInvalidos) {
  test(`validación 400: ${nombre}`, async () => {
    stubFetch({});
    const e = await fallo(new RutasService().cercanos(body));
    assert.equal(e.getStatus(), 400);
    assert.equal(urls.length, 0, 'no debe llamar a OSRM');
    sinCoordenadas(e);
  });
}

test('25 destinos es válido', async () => {
  const ds = Array.from({ length: 25 }, (_, i) => ({ id: i, lat: 5.06, lng: -75.5 }));
  stubFetch({ code: 'Ok', durations: [[0, ...ds.map(() => 1)]], distances: [[0, ...ds.map(() => 2)]] });
  const r = await new RutasService().cercanos({ origen, destinos: ds });
  assert.equal(r.resultados.length, 25);
});
