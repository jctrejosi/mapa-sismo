# Importación de tableros externos

`import-externos.mjs` migra los catálogos ciudadanos de la emergencia (CaliSolidario,
Corag, Pereira Responde y Terremoto Colombia) a las tablas de mapa-sismo.

## Origen de los datos

Los catálogos viven en el repo del scraper:

```
<repo-scraper>/web_scraper/scanner/<fuente>/catalog.json
```

Por defecto se leen desde `../../Descargas/Vassago/web_scraper/scanner`. Se puede
cambiar con `--catalogs <ruta>` o `CATALOGOS_EXTERNOS`.

## Comandos

```sh
cd backend
node scripts/import-externos.mjs plan                 # qué se importaría (no escribe)
node scripts/import-externos.mjs estado               # filas por fuente y ciudad
node scripts/import-externos.mjs apply                # importa todo (transacción)
node scripts/import-externos.mjs apply --solo=corag   # una fuente
node scripts/import-externos.mjs apply --limite=50    # prueba corta
node scripts/import-externos.mjs apply --cerrar       # cierra lo que ya no está en la fuente
node scripts/import-externos.mjs deconstruir          # geocodificación inversa de ubicaciones
```

Atajos: `npm run db:plan-externos`, `npm run db:import-externos`,
`npm run db:estado-externos`.

## Mapeo

| Fuente | Entidad | Tabla |
|---|---|---|
| CaliSolidario | `need` / `offer` | `necesidades` / `ofrecimientos` |
| Corag | `need` / `offer` / `pet_ads` | `necesidades` / `ofrecimientos` / `mascotas_perdidas` |
| Pereira Responde | `housing` / resto | `reportes_danos` / `necesidades` |
| Terremoto Colombia | `building` / resto / `acopio` / `hospitals` / `pets` | `reportes_danos` / `necesidades` / `centros_acopio` / `puntos_apoyo` / `mascotas_perdidas` |

Reglas:

- **Ciudades soportadas**: manizales, pereira, cali, quibdo, norte_valle, armenia y
  riosucio. Lo que cae fuera se omite (el catálogo lo reporta en el `plan`).
- **Dosquebradas** se agrupa en Pereira (área metropolitana): mapa-sismo no la tiene
  como ciudad y se perderían ~40 puntos y mascotas.
- **Tipos**: se traducen a los tipos canónicos de la UI (`Comida y agua`,
  `Refugio y abrigo`, `Maquinaria y rescate`, `Otro`, …).
- **Prioridad**: Corag usa su urgencia (`urgent`/`needed`/`stable`); el resto queda
  en `media`.
- **Estado**: `resolved`/`completed` entran como `atendida` (necesidades) o
  `entregado` (ofrecimientos).
- **Daños**: Pereira (`risk high` → `severo`, `medium` → `moderado`) y Terremoto
  (`building`) entran a `reportes_danos` con radicado `PR-…` / `TC-…`. La pestaña
  “Daños” de la UI solo se muestra en Manizales, pero los registros sí aparecen en
  el panel de Reportes y en la capa del mapa.
- **Sin contacto**: CaliSolidario, Pereira Responde y Terremoto no publican teléfono.
  Se importan igual (`reportado_por` = fuente) y la descripción lleva el enlace de
  origen cuando existe.
- **No migrado**: personas desaparecidas de Terremoto (323). mapa-sismo no tiene
  entidad para eso; requiere tabla, endpoints y política de datos propia.

## Idempotencia y sincronización

La tabla `import_origen` (migración `0018_import_origen`) guarda
`fuente + origen_id + entidad → destino_tabla/destino_id` y un `hash` del contenido.
Re-ejecutar:

- no duplica (misma huella);
- actualiza la fila si la fuente cambió;
- con `--cerrar`, marca `atendida`/`entregado` lo que desapareció del catálogo.

No se usa la API del backend a propósito: `necesidades.create` manda WhatsApp,
audita y clasifica con IA; una carga masiva por HTTP dispararía todo eso.

## Geocodificación

Nominatim (el mismo proveedor que ya usa la app) con caché en
`backend/scripts/cache/geocode.json` y 1 petición/segundo. Solo se geocodifica lo
que no trae coordenadas (CaliSolidario, 172 puntos de Corag y algunos hospitales y
mascotas). Si una dirección no resuelve, la fila se omite (no se inventa un punto).

Para producción conviene definir `NOMINATIM_UA` con un contacto real.

### Reconstrucción de ubicaciones (`deconstruir`)

Algunas fuentes solo publican “Ubicación registrada” o dejan el barrio vacío.
`deconstruir` hace geocodificación inversa sobre las coordenadas ya importadas:

- rellena `reportes_danos.direccion` con calle + barrio + zona;
- rellena `sectores.barrio`;
- renombra los sectores cuyo nombre era genérico.

No toca nombres ni direcciones que ya eran útiles. Resultado de la corrida
(2026-11-21): **137 daños** con dirección reconstruida, **119 barrios**
completados y **13 sectores** renombrados. Quedaron 19 sectores sin barrio
(Nominatim no devolvió barrio, pero sí tienen nombre y coordenada).

## Resultado de la corrida (2026-11-21, base local)

| Fuente | Importados | Omitidos |
|---|---:|---:|
| CaliSolidario | 200 (158 necesidades + 42 ofertas) | 17 sin geocodificar + 9 fuera/duplicados |
| Corag | 681 (407 necesidades + 203 ofertas + 71 mascotas) | 26 mascotas sin geocodificar + 35 fuera/duplicados |
| Pereira Responde | 272 (120 necesidades + 152 daños) | 13 duplicados |
| Terremoto Colombia | 244 (87 necesidades + 66 daños + 86 acopios + 4 hospitales + 1 mascota) | 3 sin geocodificar + 299 fuera de ciudad |

Total: **1.397 filas** mapeadas en `import_origen`.
