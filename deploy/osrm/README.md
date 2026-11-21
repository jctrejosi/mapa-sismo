# OSRM (rutas por calles)

Motor OSRM auto-hospedado (`osrm/osrm-backend`, algoritmo MLD, perfil `car`) con
el extracto de Manizales. Lo consume solo el backend (`OSRM_URL`), nunca la app.
Detalle y contrato de la API: [`docs/rutas-osrm.md`](../../docs/rutas-osrm.md).

```bash
# 1. Preparar datos (una vez; descarga ~313 MB de Geofabrik; requiere osmium y Docker)
./deploy/osrm/prepare.sh
# 2. Levantar (servicio `osrm` del compose raíz, perfil opcional `routing`)
docker compose --profile routing up -d osrm
# 3. Apuntar el backend: OSRM_URL=http://osrm:5000 en .env y recrear el backend
```

`data/` (extractos y grafo) no se versiona. El puerto 5000 solo escucha en 127.0.0.1.
