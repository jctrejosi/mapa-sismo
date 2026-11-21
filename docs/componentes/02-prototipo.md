# Componente 2 · Prototipo de la solución (25 pts)

> Contexto independiente para la demo en vivo y la diapositiva 2.
> Proyecto: **Monitor sísmico** (`mapa-sismo`).
> Regla: **lo que no esté funcionando el sábado se presenta como fase siguiente, no como hecho.**

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿cómo funciona la propuesta?
- **Peso:** 25 de 100, el más alto.
- **Qué mira:** creatividad, pertenencia al problema, que **funcione de verdad** y que haya evidencia o demostración.

Un prototipo modesto que corre en vivo vale más que uno ambicioso que se cae.

---

## 2. La propuesta en una frase

> Un mismo reporte de daño entra por tres canales —app sin conexión, SMS y voz— termina en la misma tabla y aparece en el mismo mapa en vivo para quien coordina.

## 3. Qué ya funciona hoy (verificado en el repo)

| Capacidad | Evidencia | Estado |
|---|---|---|
| Backend NestJS + Drizzle + Postgres 16, con 31 módulos y prefijo global `/api` | `backend/src/app.module.ts`, `main.ts` | Corre |
| Migraciones automáticas al arrancar | `backend/src/db/migrate.ts` | Corre |
| SSE en vivo | `GET /api/events` (`backend/src/events/events.module.ts`) | Corre |
| Mapa público + panel administrativo | `interfaz web/`, `interfaz web admin/` | Corre |
| App Android (Capacitor) con geolocalización, cámara y fotos comprimidas | `interfaz web movile/`, `android/`, `apk/` | Corre |
| Radicado/PIN + confirmación por WhatsApp (o Vassago) | `backend/src/common/whatsapp.ts` | Corre (sin credenciales se omite sin romper) |
| Seguimiento por WhatsApp con respuesta SÍ/NO | `backend/src/seguimiento/` | Corre |
| Bot Anay con function calling (`realizar_reporte`, `buscar_ayuda`) y tope de gasto | `bot/app/main.py`, `POST /chat` | Corre |
| Clasificación del tipo de necesidad | `ia-service/app/`, `POST /clasificar` | Corre |
| **Deduplicación** con puntaje y motivos, y botón "No es duplicado" | `backend/src/duplicados/`, `POST /api/duplicados/:tabla/:id/descartar` | Corre |
| **Verificación de fotos**: repetida (sha256), metadatos de IA, coherencia con visión | `backend/src/imagenes/` | Corre (Groq con internet) |
| **Privacidad Ley 1581**: teléfonos enmascarados en toda respuesta pública y en SSE | `backend/src/common/privacidad.ts` | Corre |
| **Voz→texto** con respaldo local | `POST /api/voz/transcribir` (`backend/src/voz/`) | Corre |
| **Métricas de impacto en vivo** | `GET /api/metricas` | Corre |
| **Nodo ESP32**: AP `sismico`, cola LittleFS, WebSocket, puente HTTP/MQTT | `esp32/` | Prototipo compilado (RAM 18,8 %, flash 90,4 %) |
| **SOS por BLE** entre teléfonos | `interfaz web movile/src/services/sosBeacon.ts`, `bleTransport.ts` | Prototipo con simulador y plugin nativo |

## 4. Lo que todavía no existe (no se demuestra)

| Pendiente | Por qué no está | Cómo se presenta |
|---|---|---|
| Cola offline persistente en la app (IndexedDB + `client_id`) | En curso | "En desarrollo; hoy la app abre sin red pero los envíos requieren API" |
| SMS entrante/saliente | En curso | "Canal diseñado; proveedor por elegir" |
| Build iOS firmado en dispositivo | Nunca se compiló en Mac | "App Android en vivo; iOS en el plan" |
| PostGIS, H3, alertas CAP, correlación USGS | Fase posterior | "Plan 61–90 días" |

---

## 5. Arquitectura que se muestra

```mermaid
graph TD
    A["Teléfono sin datos · app Android"] -->|"HTTP al volver la red"| B["API NestJS · /api"]
    C["Teléfono con GSM · SMS"] -->|"webhook"| B
    D["Persona que habla · voz"] -->|"audio"| E["/api/voz/transcribir"]
    E -->|"texto"| F["Bot Anay · /chat"]
    F --> B
    G["Nodo ESP32 · WiFi sismico"] -->|"cola LittleFS"| B
    B --> H[("Postgres 16")]
    H --> I["SSE /api/events"]
    I --> J["Mapa público"]
    I --> K["Panel de la UGR"]
    B --> L["WhatsApp · radicado y estado"]
```

Mensaje técnico: **tres entradas, una sola tabla, un solo mapa, sin duplicados al reintentar.**

---

## 6. Guion de demo de 3 minutos

Preparación: Android/iOS con la app instalada, panel abierto en pantalla grande, modo avión a la mano, **video de respaldo de 60 s** y capturas impresas. Solo datos inventados.

| Tiempo | Acción | Frase |
|---|---|---|
| 0:00–0:20 | Mapa con reportes en pantalla grande | "Después de un sismo, quien coordina necesita saber dónde hay daños. Pero la red falla." |
| 0:20–0:50 | Modo avión; crear reporte en la app | "Sin datos, el reporte queda en el teléfono y se envía solo cuando vuelva la señal." `[si la cola está lista]` |
| 0:50–1:20 | Llega un reporte por SMS | "Con solo cobertura de llamadas y mensajes también se puede reportar." `[si SMS está listo]` |
| 1:20–1:50 | Dictar un reporte | "Y si no puedes escribir, hablas." |
| 1:50–2:20 | Encender datos; los reportes aparecen | "Al volver la conexión, todo se sincroniza sin duplicados." |
| 2:20–2:40 | Mostrar panel: duplicado marcado, teléfonos ocultos, métricas | "El operador ve el reporte, su puntaje de duplicado y decide; los datos personales no se publican." |
| 2:40–3:00 | Cierre | "Es una prueba de concepto; en 90 días la llevamos a un piloto con una UGR." |

**Regla de oro:** si una fila no funciona, se salta y se dice "esto es fase siguiente". **No se simula en vivo algo que no existe.**

---

## 7. Demo mínima garantizada (plan B, 100 % con lo que corre)

Esta secuencia no depende de cola offline, SMS ni voz:

1. Reporte de daño desde la app Android con foto → `POST /api/danos`.
2. El reporte aparece en el mapa vía SSE en menos de un segundo.
3. Segundo reporte casi igual → el panel lo marca **posible duplicado con motivos** (teléfono, zona, texto, dirección).
4. Confirmación por WhatsApp con radicado/PIN.
5. `GET /api/metricas` con cifras calculadas en vivo (reportes, duplicados, fotos, atención).

Prueba en frío del plan B (para ensayar):

```sh
# reportes y daños
curl -s http://localhost:3000/api/danos | head -c 400
# métricas en vivo
curl -s http://localhost:3000/api/metricas | head -c 800
# estado de la transcripción de voz
curl -s http://localhost:3000/api/voz/estado
```

---

## 8. Riesgos de la demo y mitigación

| Riesgo | Prob. | Mitigación |
|---|---|---|
| Falla la red del recinto | Media | Video pregrabado + capturas; hotspot propio |
| El iPhone no compila a tiempo | Media | Demo en Android; iOS se declara en el plan |
| El SMS no llega en vivo | Alta | Webhook con mensaje de prueba pregrabado en video |
| La voz falla en el WebView | Media | Dictar desde el navegador; si no, video |
| El jurado pregunta "¿esto es real?" | Baja | Mostrar endpoints y panel en vivo, no diapositivas |

---

## 9. Checklist antes de congelar

- [ ] La demo corre de punta a punta **dos veces seguidas** sin reiniciar.
- [ ] Hay video de respaldo y capturas impresas.
- [ ] Todos los datos son inventados y se dice en voz alta.
- [ ] Cada fila del guion tiene dueño y frase asignada.
- [ ] Lo que no funciona está etiquetado "fase siguiente" en la diapositiva.
- [ ] El panel muestra duplicados, privacidad y métricas (lo que diferencia el prototipo).
