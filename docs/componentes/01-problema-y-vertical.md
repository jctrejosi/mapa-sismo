# Componente 1 · Problema y vertical (20 pts)

> Contexto independiente para la diapositiva 1 y el primer minuto del pitch.
> Proyecto: **Monitor sísmico** (`mapa-sismo`), Hackathon UNAL Manizales 2026.
> Regla del repo: **ninguna cifra sin fuente citada**. Lo marcado `[POR CONFIRMAR]` no se dice en el escenario.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué necesidad concreta existe?
- **Peso:** 20 de 100. Escala: excelente 100 %, sólido 75 %, parcial 50 %, incipiente 25 %, no evidenciado 0 %.
- **Vertical 5:** Datos, alerta y coordinación.
- **Pregunta del reto (textual):** *¿cómo convertir información dispersa en decisiones confiables y oportunas?*
- **Escenario declarado:** recuperación después de un terremoto en el Eje Cafetero.

El jurado premia la **calidad del problema**: que sea real, localizable, con afectados identificables y que pertenezca de verdad a la vertical. No premia la tecnología en este componente.

---

## 2. La respuesta del proyecto en una frase

> Después de un sismo, la red de datos se satura o cae y los reportes de daño llegan tarde, dispersos y por canales que nadie consolida; quien coordina decide con un mapa incompleto. Monitor sísmico convierte esos reportes —aunque lleguen sin internet, por SMS o por voz— en una sola tabla y un solo mapa, en tiempo real.

Versión para el escenario: **"Reportar un daño después de un sismo aunque no haya internet, y que el reporte aparezca en el mapa de quien coordina."**

---

## 3. El problema, desarmado en tres fallas concretas

No es "falta una app". Son tres fallas encadenadas que se refuerzan entre sí:

| # | Falla | Qué pasa en el terreno | Consecuencia para quien coordina |
|---|---|---|---|
| 1 | **Canal único (datos móviles)** | El reporte ciudadano asume internet. Tras un sismo la red se satura o el servicio cae. | Solo llega la información de quien tiene señal, y llega tarde. |
| 2 | **Información dispersa y sin esquema** | Los daños se reportan por WhatsApp a un conocido, por llamada a la emisora, en redes sociales, en papel en un albergue, o no se reportan. | Nadie tiene la lista completa; el mapa se arma con lo que alguien alcanzó a copiar. |
| 3 | **Sin consolidación ni trazabilidad** | No hay identificador único por reporte, ni estado, ni forma de saber quién lo atendió; los reportes repetidos inflan el mapa. | Se envía ayuda al mismo sitio dos veces y se dejan zonas sin visitar. |

**Por qué es de la vertical 5:** la pregunta del reto es literalmente el problema. El producto es el paso de *información dispersa* a *decisión oportuna*; el mapa es la salida, no el fin.

**Delimitación que da credibilidad:** la app declara en pantalla que **no es un canal de emergencia** y remite al 123 (`interfaz web movile/src/pages/DanosPage.tsx`, `AyudaPage.tsx`). No competimos con la línea de emergencias: complementamos la **evaluación de daños** que necesita la UGR o el PMU para priorizar visitas y recursos.

---

## 4. Anclaje local (Eje Cafetero)

El problema no es hipotético en esta región. Hechos de contexto a citar **solo si se verifican en fuente oficial**:

| Hecho | Fuente a consultar | Uso en el pitch |
|---|---|---|
| Sismo del Quindío, 25 de enero de 1999, magnitud y víctimas `[POR CONFIRMAR cifra]` | SGC / UNGRD | "Ya vivimos un sismo destructor en el Eje Cafetero" |
| Manizales está en zona de amenaza sísmica alta, asociada al sistema de fallas Romeral `[POR CONFIRMAR]` | SGC, mapa de amenaza sísmica | "Nuestra ciudad convive con esa amenaza" |
| Avalancha de Armero (Nevado del Ruiz, 1985) como precedente de coordinación tardía `[POR CONFIRMAR]` | SGC / UNGRD | "La coordinación oportuna salva vidas; la información tardía no" |
| La red de datos se satura/cae tras un desastre | ITU / GSMA | "Tras un sismo lo primero que se cae es el dato" |

**Cómo citar:** una línea de fuente bajo cada cifra (`Fuente: SGC, informe X, año`). Si no se consigue la fuente a tiempo, **se quita la cifra y se cuenta el caso concreto** (una UGR, un simulacro, una entrevista). Un dato sin fuente resta más de lo que suma.

**Alternativa sin cifras:** 2–3 entrevistas cortas (UGR de Manizales, Defensa Civil, un docente de la UNAL) y citar textual: "el operador nos dijo que…". Eso también es evidencia honesta.

---

## 5. Beneficiarios (quién sufre y quién decide)

| Nivel | Quién | Qué necesita | Cómo lo toca el producto |
|---|---|---|---|
| **Primario (decisor)** | Operador de la UGR municipal o del PMU | Ver el daño consolidado, confiable y a tiempo para priorizar visitas y recursos | Panel administrativo + mapa en vivo + métricas de atención |
| **Secundario (afectado)** | Familia con vivienda afectada, sin datos o sin alfabetización digital | Que su reporte llegue y poder saber en qué va | App con cola offline, SMS, voz, radicado/PIN y consulta de estado |
| **Terciario (ejecutor)** | Defensa Civil, Cruz Roja, bomberos, voluntarios | Saber dónde ir sin repetir visitas | Reportes georreferenciados con estado y "Yo te ayudo" |
| **Cuarto (analista)** | Universidad, SGC, UNGRD | Datos agregados para evaluar la respuesta | `GET /api/metricas`, pública y anónima |

**Usuario de arranque del piloto:** una UGR municipal o un PMU. No se vende a una entidad nacional en 90 días.

---

## 6. Evidencia que ya existe (y se puede mostrar)

El propio producto documenta la forma del problema. Verificado en el repo:

- **El reporte de daño ya está estructurado** (`backend/src/db/schema.ts`, tabla `reportes_danos`): `tipo_inmueble`, `direccion`, `lat`/`lng`, `habitado` (`si|no|evacuado`), `nivel_percibido` (`leve|moderado|severo|colapso`), `descripcion`, `imagen`, `nombre_reporta`, `telefono_reporta`, `cedula_reporta`, `estado` (`pendiente|visita_programada|visitado`), `fecha_visita` y `resultado_visita`.
- **El reporte de necesidad ya está categorizado** (`ia-service/app/`): 10 categorías canónicas (comida y agua, servicios médicos, atención psicosocial, refugio y abrigo, escombros, maquinaria y rescate, transporte, voluntariado, mascotas, otro).
- **La dispersión está medida, no supuesta** (`VERIFICACION.md` §4): sobre un conjunto **sintético etiquetado** de 300 situaciones (semilla fija, barrios de Manizales, 0–3 duplicados por situación), el detector alcanza **99,5–100 % de precisión y 93,3–96,3 % de exhaustividad cuando el reporte trae dirección**; cae a **56–74 % de precisión** cuando no la trae. Es evidencia directa de que la gente reporta el mismo daño varias veces.
- **Trazabilidad ya implementada**: radicado/PIN, consulta de estado, auditoría (`backend/src/audit/`) y confirmación por WhatsApp (`backend/src/common/whatsapp.ts`).
- **Métricas de atención en vivo** (`backend/src/metricas/metricas.module.ts`): mediana de horas hasta la atención y hasta el primer voluntario, calculadas desde la base.

---

## 7. Estructura sugerida de la diapositiva

1. **Título-problema:** "Cuando la red cae, el mapa de daños se apaga."
2. **Las tres fallas** (tabla de la sección 3), en una sola imagen.
3. **Una cifra con fuente** (o el caso citado) + una foto del contexto local.
4. **Beneficiario:** "quien coordina la UGR no necesita otra app; necesita el mapa completo".
5. **Pertenencia a la vertical:** la pregunta del reto, respondida en una línea.

---

## 8. Guion de 40 segundos

> "El 25 de enero de 1999 un sismo de magnitud 6,2 destruyó buena parte del Eje Cafetero `[verificar cifra con SGC/UNGRD]`. En un sismo, primero se cae la red de datos; y los reportes de daño llegan por WhatsApp, por llamada a la emisora, en papel. Quien coordina la respuesta —la UGR, el PMU— arma el mapa con lo que alcanzó a copiar. Ese es el problema: no falta solidaridad, falta información consolidada a tiempo. Nuestra vertical es datos, alerta y coordinación, y atacamos exactamente ese paso: convertir información dispersa en una decisión oportuna."

---

## 9. Checklist antes de congelar

- [ ] Cada cifra tiene fuente, año y enlace; ninguna quedó "de memoria".
- [ ] La diapositiva dice la vertical y responde la pregunta del reto.
- [ ] El beneficiario primario está nombrado (UGR/PMU), no "la sociedad".
- [ ] Se aclara que la app **no** reemplaza la línea 123.
- [ ] El problema se puede enunciar sin mencionar la solución.
- [ ] Si un dato no se pudo verificar, se eliminó en vez de suavizarlo.
