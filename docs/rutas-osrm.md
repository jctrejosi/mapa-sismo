# Orden por cercanía con distancia real por calles (OSRM)

La app ordena los reportes "del más cercano al más lejano" respecto a la posición
del usuario. El backend calcula la distancia por calles con **OSRM** auto-hospedado
(Docker, algoritmo MLD, perfil `car`) en **una sola petición `table`**:
`GET {OSRM_URL}/table/v1/car/{origen};{d1};{d2}...?sources=0&annotations=duration,distance`.
OSRM solo lo consume el backend; la app nunca lo llama.

## API

`POST /api/rutas/cercanos` (throttling: 30/min por IP)

```json
{ "origen": { "lat": 5.0669, "lng": -75.5166 },
  "destinos": [ { "id": "a", "lat": 5.0682, "lng": -75.4910 } ] }
```

200: `{ "proveedor": "osrm", "resultados": [ { "id": "a", "metros": 2500.1, "segundos": 310.4 } ] }`
(mismo orden que `destinos`; `metros`/`segundos` son `null` si no hay ruta a ese destino;
si OSRM responde `code` distinto de `Ok`, todos van en `null`).

- **400**: coordenadas no finitas o fuera de Colombia (lat -5..14, lng -82..-66), 0 o más de 25 destinos, ids repetidos o ausentes.
- **503** `{ "message": ... }`: `OSRM_URL` sin configurar, OSRM caído, error HTTP 5xx o sin respuesta en 3 s. El cliente ordena en línea recta.
- **429**: throttling.

## Levantar OSRM

```bash
./deploy/osrm/prepare.sh                         # una vez: descarga Colombia (~313 MB), recorta Manizales, extract/partition/customize
docker compose --profile routing up -d osrm      # el servicio no arranca con un `docker compose up` normal
```

Luego define `OSRM_URL=http://osrm:5000` en el `.env` de la raíz (en desarrollo local, `http://127.0.0.1:5000`
en `backend/.env`) y recrea el backend. Puerto 5000 solo en 127.0.0.1. Sin `OSRM_URL` el endpoint responde 503 y todo lo demás funciona igual.

## Limitación

El extracto cubre **solo Manizales** (bbox lon -75.60..-75.37, lat 4.97..5.16). Fuera de ahí OSRM no
encuentra ruta (resultados `null`) y la app ordena en línea recta. Para otra ciudad hay que ampliar el bbox en `prepare.sh`.

## Privacidad (Ley 1581)

La posición del usuario es dato personal: el backend **no la guarda ni la escribe en logs o mensajes de error**
y por eso el endpoint es POST (no queda en la URL ni en logs de acceso). Hacia OSRM las coordenadas viajan en la
URL de la red interna del servidor, lo cual es aceptable; esa URL tampoco se registra.
