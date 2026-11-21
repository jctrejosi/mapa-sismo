# Pitch y guion de demo — Monitor sísmico

> Borrador de Alejandro. Lo marcado con **[POR CONFIRMAR]** no se puede afirmar hasta tenerlo probado o con fuente.
> Regla: no afirmar cifras que no hayamos medido, y usar solo datos inventados en la demo.

## Frase de una línea
Reportar un daño tras un sismo aunque no haya internet: por la app, por SMS o hablando, y que el reporte aparezca en el mapa de quien coordina.

## Los seis componentes

### 1. Problema + vertical (20 pts)
- Tras un sismo la red de datos se satura o cae. Los reportes de daño llegan tarde, dispersos o no llegan, y quien coordina no puede decidir a tiempo.
- Vertical: gestión del riesgo de desastres, con una UGR o un PMU como primer usuario.
- **[POR CONFIRMAR]** Dos cifras con fuente citada sobre pérdida de cobertura o demora de reportes tras un sismo. Si no hay fuente, no se dice la cifra.

### 2. Prototipo (25 pts)
- Ya funciona hoy: app móvil (Android e iOS), mapa en tiempo real, panel de administración, bot Sísmico para reportar por conversación, confirmación por WhatsApp.
- Lo que mostramos en la demo: ver guion abajo.
- **[POR CONFIRMAR]** Qué de offline, SMS y voz estará funcionando en vivo el sábado. Lo que no esté, se presenta como fase siguiente, no como hecho.

### 3. Conocimiento (15 pts)
- Cola local con sincronización sin duplicados (cada reporte lleva un identificador propio).
- Reconocimiento de voz y mensajería SMS.
- Estándares abiertos y piezas de código abierto.
- **[POR CONFIRMAR]** Estudio de patentabilidad (Felipe). Nota para no equivocarnos: el software "como tal" suele quedar excluido de patente en la Decisión 486 de la CAN; se verifica con los asesores antes de afirmar nada.

### 4. Plan 30–90 días (15 pts)
- Días 1–30: reporte sin conexión estable en la app y por SMS, con pruebas de campo simuladas.
- Días 31–60: piloto cerrado con una UGR o un PMU; ajustes con sus usuarios.
- Días 61–90: medir y decidir; ver métricas en el componente 6.
- Cada fase con un hito y una métrica. **[POR CONFIRMAR]** Qué UGR o PMU contactamos.

### 5. Viabilidad + aliados (15 pts)
- Costos bajos: ya hay despliegue con Docker, y el gasto de IA tiene un tope diario configurado.
- Riesgos y mitigación: proveedor de SMS no elegido (probar uno con plan gratuito), voz en iPhone sin probar (plan B: escribir), datos personales (aviso de privacidad, ver abajo).
- Aliados por tipo: UGR/PMU (usuario), operador de telefonía o proveedor de SMS (canal), universidad (validación).

### 6. Impactos (10 pts)
- Qué cambia: más reportes que llegan sin datos móviles y antes.
- Cómo se mide (todo **[POR MEDIR]**, no hay cifra aún): reportes enviados sin datos móviles, tiempo desde el envío hasta verse en el mapa, reportes por voz completados sin ayuda.

## Privacidad (decirlo en el pitch)
`reportes_danos` guarda nombre, teléfono y cédula. Para la demo solo datos inventados. Tratamiento conforme a la Ley 1581 de 2012; aviso de privacidad visible en la app. **[POR CONFIRMAR]** que el aviso exista en la app.

## Guion de la demo de 3 minutos

Preparación (antes de subir al escenario):
- iPhone con la app instalada y datos de prueba inventados.
- Panel de administración abierto en la pantalla grande.
- Modo avión listo para activar. Plan B: capturas y un video corto de la demo, por si falla la red.

| Tiempo | Qué se hace | Qué se dice |
|---|---|---|
| 0:00–0:20 | Se muestra el mapa con la pantalla grande | "Después de un sismo, quien coordina necesita saber dónde hay daños. Pero la red falla." |
| 0:20–0:50 | Se activa modo avión. Se crea un reporte en la app | "Sin datos móviles, el reporte se guarda en el teléfono." **[depende de la cola offline]** |
| 0:50–1:20 | Llega un reporte por SMS | "Con solo cobertura de llamadas y mensajes, también se puede reportar." **[depende de SMS]** |
| 1:20–1:50 | Se dicta un reporte por voz | "Y si no puedes escribir, hablas." **[depende de voz]** |
| 1:50–2:30 | Se apaga el modo avión; los reportes aparecen en el mapa y el panel | "Al volver la conexión, todo se sincroniza sin duplicados." |
| 2:30–3:00 | Cierre | "Es una prueba de concepto. En 90 días la llevamos a un piloto real." |

Si alguna pieza no funciona el sábado, se salta su fila y se dice con claridad que es fase siguiente. No se simula en vivo algo que no existe.
