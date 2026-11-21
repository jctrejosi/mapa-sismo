# Componente 1 · Problema y vertical (20 pts)

> Contexto independiente para redactar la diapositiva 1 y el primer minuto del pitch.
> Proyecto: **Monitor sísmico** (`mapa-sismo`), Hackathon UNAL Manizales 2026, Reto 5.
> Regla del repo: **ninguna cifra sin fuente citada y verificable**. Lo marcado `[POR CONFIRMAR]` no se dice en el escenario.

---

## 1. Qué evalúa el jurado

- **Pregunta guía oficial:** ¿qué necesidad concreta existe?
- **Peso:** 20 de 100 puntos. Escala: excelente 100 %, sólido 75 %, parcial 50 %, incipiente 25 %, no evidenciado 0 %.
- **Vertical 5:** Datos, alerta y coordinación.
- **Pregunta del reto:** ¿cómo convertir información dispersa en decisiones confiables y oportunas?
- **Escenario declarado:** recuperación después de un terremoto en el Eje Cafetero.

Lo que el jurado premia aquí no es la tecnología, sino la **calidad del problema**: que sea real, específico, con afectados identificables y que pertenezca de verdad a la vertical.

---

## 2. La respuesta del proyecto en una frase

> Después de un sismo, la red de datos se satura o cae y los reportes de daño llegan tarde, dispersos y por canales que nadie consolida; quien coordina la respuesta decide con un mapa incompleto. Monitor sísmico convierte esos reportes —aunque lleguen sin internet, por SMS o por voz— en una sola tabla y un solo mapa, en tiempo real.

Versión corta para el escenario: **"Reportar un daño después de un sismo aunque no haya internet, y que el reporte aparezca en el mapa de quien coordina."**

---

## 3. El problema, desarmado en tres fallas

El problema no es "falta una app". Son tres fallas encadenadas que se refuerzan entre sí:

| # | Falla | Qué pasa en el terreno | Consecuencia para quien coordina |
|---|---|---|---|
| 1 | **Canal único** | El reporte ciudadano asume datos móviles. Tras un sismo la red se satura (miles de personas intentando a la vez) o cae el servicio. | Solo llega la información de quien tiene señal, y llega tarde. |
| 2 | **Información dispersa** | Los daños se reportan por WhatsApp a un conocido, por llamada a la emisora, en redes sociales, en papel en un albergue, o no se reportan. | Nadie tiene la lista completa; el mapa se arma con lo que alguien alcanzó a copiar. |
| 3 | **Sin consolidación ni trazabilidad** | No hay un identificador único por reporte, ni estado, ni forma de saber quién lo atendió. Reportes repetidos inflan el mapa. | Se envía ayuda al mismo sitio dos veces y se dejan zonas sin visitar. |

**Por qué esto es de la vertical 5:** la pregunta del reto es exactamente el problema. No estamos agregando un mapa a una emergencia; estamos resolviendo el paso de *información dispersa* a *decisión oportuna*. El mapa es la salida, no el producto.

**Importante para la credibilidad:** la app declara en pantalla que **no es un canal de emergencia** y remite al 123 (`interfaz web movile/src/pages/DanosPage.tsx`, `AyudaPage.tsx`). Eso no debilita el problema: lo delimita. No competimos con la línea de emergencias; complementamos la **evaluación de daños** que necesita la UGR o el PMU para priorizar visitas y recursos.

---

## 4. Beneficiarios (quién sufre y quién decide)

| Nivel | Quién | Qué necesita | Cómo lo toca el producto |
|---|---|---|---|
| **Primario (decisor)** | Operador de la UGR municipal o del PMU | Ver el daño consolidado, confiable y a tiempo para priorizar visitas y recursos | Panel administrativo + mapa en vivo + métricas de atención |
| **Secundario (afectado)** | Familia con vivienda afectada, sin datos móviles o sin alfabetización digital | Que su reporte llegue y poder saber en qué va | App con cola offline, SMS, voz, radicado y consulta de estado |
| **Terciario (ejecutor)** | Organismos de socorro, Defensa Civil, Cruz Roja, bomberos, voluntarios | Saber dónde ir sin repetir visitas | Reportes georreferenciados con estado y "Yo te ayudo" |
| **Cuarto (analista)** | Universidad, SGC, UNGRD | Datos agregados para evaluar la respuesta | `/api/metricas` pública y anónima |

**Usuario de arranque del piloto:** una UGR municipal o un PMU. No pretendemos venderle a una entidad nacional en 90 días.

---

## 5. Evidencia que ya existe (y que se puede mostrar)

No hay que inventar el problema: el propio producto documenta su forma.

- **Modelo de datos del reporte ciudadano** (`backend/src/db/schema.ts`): 10 tipos de necesidad canónicos (comida y agua, servicios médicos, atención psicosocial, refugio, escombros, maquinaria y rescate, transporte, voluntariado, mascotas, otro), más `reportes_danos` con tipo de inmueble, dirección, nivel de daño percibido, habitado, foto y estado de visita.
- **Duplicación medida, no supuesta** (`VERIFICACION.md` §4): sobre un conjunto **sintético etiquetado** de 300 situaciones con semilla fija, el detector actual alcanza **99,5–100 % de precisión y 93,3–96,3 % de exhaustividad** cuando el reporte trae dirección; baja a **56–74 % de precisión** cuando no la trae. Lectura honesta: **la gente reporta el mismo daño varias veces**, y sin datos concretos ni una persona los distingue. Ese número es evidencia del problema de dispersión, medido en nuestro propio banco de pruebas.
- **Trazabilidad ya implementada**: radicado/PIN, consulta de estado (`pendiente | visita_programada | visitado`), auditoría y confirmación por WhatsApp (`backend/src/common/whatsapp.ts`).
- **Métricas en vivo** (`backend/src/metricas/metricas.module.ts`): tiempo mediano hasta la atención y hasta el primer voluntario, calculados desde la base. Sirven para decir "así se mide hoy", no para afirmar resultados.

---

## 6. Cifras: qué citar y cómo verificarlo

**No usar cifras de memoria.** Antes de la diapositiva, cada número debe tener fuente, año y enlace. Estas son las fuentes correctas que hay que consultar:

| Afirmación a sustentar | Fuente primaria a consultar | Dato a extraer |
|---|---|---|
| El Eje Cafetero ya sufrió un sismo destructor | Servicio Geológico Colombiano (SGC), informe del sismo del Quindío del 25 de enero de 1999; UNGRD | Magnitud, municipios afectados, viviendas destruidas, víctimas `[POR CONFIRMAR cifra oficial]` |
| Manizales tiene amenaza sísmica alta | SGC, mapa nacional de amenaza sísmica; estudios de la UNAL Manizales | Zona de amenaza y fallas (p. ej. sistema de fallas Romeral) `[POR CONFIRMAR]` |
| La red de datos falla o se satura tras un desastre | ITU (emergencias y telecomunicaciones), GSMA (resiliencia de redes), informes post-desastre | Evidencia de congestión/caída, no un porcentaje inventado |
| Los reportes de daño llegan tarde o incompletos | UNGRD, evaluaciones EDAN/EDAN posterior; literatura de gestión del riesgo | Tiempo de consolidación o cobertura de evaluación `[POR CONFIRMAR]` |
| La ciudadanía reporta por canales informales | Estudios de crisis y redes sociales (p. ej. casos de sismos en Chile, México, Turquía) | Proporción de información no estructurada `[POR CONFIRMAR]` |

**Cómo citar en la diapositiva:** una sola línea de fuente debajo de cada cifra (`Fuente: SGC, informe X, año`). Si no se consigue la fuente a tiempo, **se elimina la cifra y se cuenta el caso concreto** (una UGR, un simulacro, una entrevista). Un dato sin fuente resta más de lo que suma.

**Alternativa si no hay cifras:** hacer 2–3 entrevistas cortas (UGR de Manizales, Defensa Civil, un ingeniero de la UNAL) y citar textualmente: "el operador nos dijo que…". Eso también es evidencia, y es honesta.

---

## 7. Estructura sugerida de la diapositiva

1. **Título-problema:** "Cuando la red cae, el mapa de daños se apaga."
2. **Las tres fallas** (tabla de la sección 3), en una sola imagen.
3. **Una cifra con fuente** (o el caso citado) + una foto del contexto local.
4. **Beneficiario:** "quien coordina la UGR no necesita otra app; necesita el mapa completo".
5. **Pertenencia a la vertical:** la pregunta del reto, respondida en una línea.

---

## 8. Guion de 40 segundos

> "El 25 de enero de 1999 un sismo de magnitud 6,2 destruyó buena parte del Eje Cafetero `[verificar magnitud y cifras con SGC/UNGRD]`. En un sismo, primero se cae la red de datos; y los reportes de daño llegan por WhatsApp, por llamada a la emisora, en papel. Quien coordina la respuesta —la UGR, el PMU— arma el mapa con lo que alcanzó a copiar. Ese es el problema: no falta solidaridad, falta información consolidada a tiempo. Nuestra vertical es datos, alerta y coordinación, y atacamos exactamente ese paso: convertir información dispersa en una decisión oportuna."

---

## 9. Checklist antes de congelar

- [ ] Cada cifra tiene fuente, año y enlace; ninguna quedó "de memoria".
- [ ] La diapositiva dice explícitamente a qué vertical pertenece y responde la pregunta del reto.
- [ ] El beneficiario primario está nombrado (UGR/PMU), no "la sociedad".
- [ ] Se aclara que la app **no** reemplaza la línea 123.
- [ ] El problema se puede enunciar sin mencionar la solución.
- [ ] Si un dato no se pudo verificar, se eliminó en vez de suavizarlo.
