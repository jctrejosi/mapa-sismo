# deploy — Monitor sísmico en el VPS (Debian 12 + Docker)

Despliegue de producción en `srv-prod` (169.58.255.64), detrás del **edge
compartido** de Caddy y Cloudflare.

```
Internet ── :80/:443 ──> edge_caddy (shared_edge) ──> monitor_web:80    (sitio público)
                                                  └─> monitor_admin:80  (panel admin)
                                                          │
                                                          │ /api → backend:3000
                                                          ▼
                                                     monitor_api  (NestJS + bot + IA)
                                                          │
                                                          ▼
                                                     monitor_db   (PostgreSQL 16)
```

## Servicios

| Contenedor | Qué corre | Red | Puerto |
|---|---|---|---|
| `monitor_db` | PostgreSQL 16 (volumen `monitor_db_data`) | interna | — |
| `monitor_api` | Backend NestJS + bot Sísmico + ia-service (`deploy/Dockerfile`) | interna | — |
| `monitor_web` | SPA pública servida por nginx | interna + `shared_edge` | — |
| `monitor_admin` | SPA de administración (nginx) | interna + `shared_edge` | — |
| `monitor_vassago` | WhatsApp Web (Vassago), opcional: perfil `whatsapp` | interna | 127.0.0.1:10000 (solo el servidor) |
| `edge_caddy` | TLS y 80/443 de todos los proyectos | `shared_edge` | 80/443 |

Ningún puerto de la aplicación se publica al host: todo entra por el edge.
`monitor_web` y `monitor_admin` proxyean `/api` y `/uploads` a `backend:3000`
(nginx.conf de cada SPA).

## Archivos

| Ruta | Para qué |
|---|---|
| `docker-compose.yml` (raíz) | Stack de producción |
| `.env.example` | Plantilla de `.env` (los secretos viven solo en el servidor) |
| `deploy/deploy.sh` | Fetch + checkout de `origin/dev` + build + recreate + healthchecks |
| `deploy/sites/monitor-sismico.caddy` | Bloque del edge para los dos dominios |
| `deploy/backup-db.sh` | Respaldo `pg_dump` con retención de 30 días |
| `deploy/seed-from-backup.sh` | Siembra inicial desde `backups/bk.sql` (idempotente) |
| `deploy/docker-compose.yml` | Prueba local del contenedor único (desarrollo) |

## Primer despliegue

### 1. Clon en el servidor (usuario `deploy`)

```bash
ssh deploy@169.58.255.64
git clone git@github.com:jctrejosi/mapa-sismo.git /home/deploy/monitor-sismico
cd /home/deploy/monitor-sismico
git checkout -B dev origin/dev
```

### 2. `.env` (solo en el servidor, permisos 600)

```bash
cp .env.example .env
chmod 600 .env
$EDITOR .env
```

- `POSTGRES_PASSWORD`: aleatoria, **solo letras y números** (entra en la URL).
- `ADMIN_PASSWORD`, `ADMIN_EDIT`, `OWNER_PASSWORD`.
- La **API key de DeepSeek se configura desde el panel web** (`Configuración →
  API key`), no hace falta fijarla en el `.env`. `DEEPSEEK_API_KEY_BOT` /
  `DEEPSEEK_API_KEY_IA_SERVICE` quedan solo como respaldo (si el panel está
  vacío) y `INTERNAL_TOKEN` es opcional (por defecto se usa `ADMIN_PASSWORD`).
- Cloudinary/WhatsApp si se usan.
- `FRONTEND_ORIGIN`: dominios web permitidos en CORS, separados por coma. Los
  orígenes del WebView de la APK/app (`https://localhost` y
  `capacitor://localhost`) **no hace falta** listarlos: el backend los añade
  siempre. Comprueba los orígenes efectivos con
  `docker logs monitor_api | grep CORS`.

### 3. Red del edge y arranque

```bash
docker network inspect shared_edge >/dev/null   # debe existir (lo crea el edge)
docker compose build
docker compose up -d
docker compose ps
```

La API aplica las migraciones de Drizzle al arrancar. Para cargar los datos del
dump legado (una sola vez):

```bash
bash deploy/seed-from-backup.sh
```

### 4. Sitio en el edge

```bash
cp deploy/sites/monitor-sismico.caddy /home/deploy/edge/sites/
bash /home/deploy/edge/deploy.sh
```

El edge valida la configuración antes de recargar; si algo falla, sigue sirviendo
la anterior. TLS usa el certificado de **origen** de Cloudflare que ya usa el
resto del servidor.

### 5. DNS (Cloudflare, zona `jcti.xyz`)

Crear registros **A proxied (naranja)** → `169.58.255.64`:

- `monitor-sismico.jcti.xyz`
- `monitor-sismico-admin.jcti.xyz`

Los hosts deben ser de **un solo nivel** bajo `jcti.xyz` (Universal SSL cubre
`jcti.xyz` y `*.jcti.xyz`).

### 6. Auto-despliegue (CI/CD)

El servidor ya tiene `jcti-autodeploy.timer` (cada 2 minutos). Añadir el
proyecto a la lista:

```bash
sudo nano /etc/systemd/system/jcti-autodeploy.service.d/10-proyectos.conf
# Environment="AUTODEPLOY_PROJECTS=ecommerce ... haures monitor-sismico"
sudo systemctl daemon-reload
```

El sondeo compara `origin/dev` con `/home/deploy/.autodeploy/monitor-sismico.ok`
y ejecuta `deploy/deploy.sh` solo si cambió. Un fallo queda en `.failed` y no se
reintenta en bucle.

## Límite de gasto por API key (DeepSeek)

El presupuesto está atado a la **API key**, no a un servicio: cualquier
proceso que use la misma clave suma al mismo contador. Así el bot Sísmico y la
clasificación de reportes del ia-service comparten el límite y un externo no
puede seguir gastando la clave entrando por otra vía.

El estado se guarda en un JSON persistente indexado por la huella SHA-256 de
la clave (nunca se guarda la clave en claro), con lock de archivo para que
varios procesos lo compartan. El día se reinicia a medianoche UTC.

| Variable | Por defecto | Para qué |
|---|---|---|
| `LLM_DAILY_BUDGET_USD` | `0.20` | Gasto máximo por API key y día |
| `LLM_DAILY_TOKEN_LIMIT` | `0` | Tope duro de tokens; `0` lo deriva del presupuesto ($0.20 / $1.20 × 1M ≈ 166.667) |
| `LLM_USAGE_FILE` | `/app/state/llm-usage.json` | Estado persistente (volumen `monitor_bot_state`) |
| `DEEPSEEK_MODEL` | `deepseek-flash` | Modelo (thinking desactivado por costo) |

Al agotarse el presupuesto, `POST /api/bot/chat` y `POST /ia/clasificar`
responden **429**. El backend ignora el 429 de la clasificación y deja el
reporte con el tipo original, así que el registro no se rompe. El consumo y el
saldo restante se ven en el `/health` del bot y del ia-service.

Para cambiarlo:

```bash
# en el servidor
nano .env      # LLM_DAILY_BUDGET_USD=0.20
docker compose up -d backend
```

## WhatsApp con Vassago

Los mensajes de WhatsApp (código del reporte y seguimiento SÍ/NO) salen por
Vassago, que abre WhatsApp Web en un Chromium dentro del contenedor
`monitor_vassago`. Solo vive en la red interna: `/api/send` no tiene clave, así
que nunca se publica a internet.

**Una sola vez, en el servidor:**

```bash
# 1. Clonar Vassago al lado de este repo (el compose lo construye desde ahí)
cd /home/deploy
git clone -b Alvaro https://github.com/jctrejosi/Vassago.git

# 2. Variables en /home/deploy/monitor-sismico/.env
#    COMPOSE_PROFILES=whatsapp
#    VASSAGO_URL=http://vassago:10000
#    VASSAGO_SESSION_SECRET=<texto aleatorio largo>   # cifra la sesión guardada
#    WHATSAPP_WEBHOOK_SECRET=<clave>                  # la usan backend y Vassago

# 3. Base de datos propia de Vassago (mismo Postgres, base aparte)
cd /home/deploy/monitor-sismico
docker compose exec db createdb -U postgres whatsapp_history

# 4. Construir y levantar (también reinicia el backend con VASSAGO_URL)
docker compose up -d --build vassago backend
```

**Vincular el número (escanear el QR), desde tu PC:**

```bash
ssh -L 10000:127.0.0.1:10000 deploy@<servidor>
# y abre http://localhost:10000/wa → WhatsApp → Dispositivos vinculados → Vincular
```

La sesión queda en el volumen `monitor_wa_data` y en la base `whatsapp_history`:
sobrevive a reinicios y despliegues. Para comprobarlo:
`docker compose exec backend node -e "fetch('http://vassago:10000/api/status').then(r=>r.text()).then(console.log)"`
(debe decir `"status":"conectado"`).

- **Un número = una sesión.** Apaga cualquier otro Vassago (por ejemplo el de un
  PC) vinculado al mismo número, o se quitan la sesión entre ellos.
- Chromium usa unos 500 MB–1 GB de RAM.
- Para actualizar Vassago: `cd /home/deploy/Vassago && git pull` y
  `docker compose up -d --build vassago` desde este repo.
- `SEGUIMIENTO_ACTIVO=true` en `.env` activa la pregunta SÍ/NO a los días del
  reporte; actívalo solo con Vassago conectado.

## Operación

```bash
# Despliegue manual
bash deploy/deploy.sh                 # origin/dev
bash deploy/deploy.sh <sha>           # commit concreto

# Estado
docker compose ps
docker logs --tail 100 monitor_api
docker logs --tail 100 monitor_db

# Salud (por el edge, una vez exista DNS)
curl -fsS https://monitor-sismico.jcti.xyz/api/stats?ciudad=manizales

# Respaldo
bash deploy/backup-db.sh
```

Programar el respaldo diario (usuario `deploy`):

```cron
15 3 * * * cd /home/deploy/monitor-sismico && bash deploy/backup-db.sh >> /home/deploy/backups/monitor-sismico.log 2>&1
```

## Despliegue continuo (CI/CD)

No hay workflows de GitHub: el despliegue lo hace el propio VPS.
`jcti-autodeploy.timer` corre cada 2 minutos, compara `origin/dev` con
`/home/deploy/.autodeploy/monitor-sismico.ok` y, si cambió, ejecuta
`deploy/deploy.sh`. No necesita runners, tokens ni abrir puertos.

- Un fallo queda en `.failed` y no se reintenta en bucle; se espera a un push
  nuevo o a un despliegue manual.
- Si más adelante quieres CI en GitHub (compilar en cada push), basta añadir un
  workflow que ejecute builds; no es necesario para desplegar.

## Troubleshooting

| Síntoma | Causa / arreglo |
|---|---|
| `shared_edge not found` | El edge no está levantado: `cd /home/deploy/edge && docker compose up -d`. |
| 502 en el dominio | Contenedor caído o nombre de host no coincide: `docker ps`, `docker logs monitor_web`. |
| La API reinicia en bucle | DB no lista o migraciones fallan: `docker logs monitor_api`; revisa `.env`. |
| 503 en el chat | No hay API key de DeepSeek: configúrala en el panel web (`Configuración → API key`) o define `DEEPSEEK_API_KEY_BOT` en `.env` como respaldo. |
| 429 en el chat o la clasificación | Se agotó `LLM_DAILY_BUDGET_USD` para esa API key (UTC). Se reinicia solo a medianoche UTC o se ajusta en `.env`. |
| La APK abre pero el mapa sale vacío | CORS: `docker logs monitor_api | grep CORS` debe listar `https://localhost` y `capacitor://localhost` (el backend los añade siempre). Si aparecen, revisa la red del teléfono. |
| El deploy no actualiza | Revisa `systemctl list-timers jcti-autodeploy.timer` y `journalctl -u jcti-autodeploy.service`. |
| `dubious ownership` en git | Ejecuta como `deploy` (el script ya usa `safe.directory`). |
