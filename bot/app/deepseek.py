"""Cliente del modelo (API compatible con OpenAI) con loop de function calling.

Orden de cada mensaje (de más barato a más caro):
1. «sí» / «no» a un registro pendiente: se guarda o cancela SIN modelo.
2. Atajos (app/atajos.py): saludos, listados, navegación, preguntas frecuentes: SIN modelo.
3. Router (app/router.py): el modelo solo ve las herramientas del tema (2-6, no 21).
4. Tras consultar datos, la respuesta la arma el sistema con plantillas (app/plantillas.py):
   el modelo no redacta datos y se ahorra su segunda llamada.
5. El texto libre del modelo pasa por guardas (app/validacion.py): números, códigos o
   enlaces sin respaldo en la conversación se rechazan.
6. Si el modelo está saturado, modo degradado (app/degradado.py) en vez de un error.

Las herramientas están en app/tools/ y el prompt de sistema en app/prompt.py.
"""
import json
import logging
import re

from . import atajos, budget, config, degradado, llm, plantillas, router, tools, validacion
from .prompt import build_system_prompt
from .tools.common import city_slug

log = logging.getLogger("bot.deepseek")

_MARKDOWN = re.compile(r"\*\*|__|`|^#{1,6}\s*|^\s*[-*•]\s+", re.MULTILINE)


def _plain_for_voice(reply: str) -> str:
    """En modo voz la respuesta se lee y se muestra tal cual: sin negritas, títulos ni viñetas."""
    lines = [_MARKDOWN.sub("", line).strip() for line in reply.splitlines()]
    return "\n".join(line for line in lines if line)


def _parse_args(raw: object) -> dict:
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(str(raw or "{}"))
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


_JSON_BLOCK = re.compile(r"\{.*\}", re.DOTALL)


def _text_tool_call(reply: str) -> tuple[str, dict] | None:
    """Detecta una llamada escrita como texto: {"function"|"name": X, "arguments"|"parameters": {...}}."""
    if '"function"' not in reply and '"name"' not in reply:
        return None
    match = _JSON_BLOCK.search(reply)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    name = data.get("function") or data.get("name")
    if not isinstance(name, str) or name not in tools.FUNCTION_MAP:
        return None
    return name, _parse_args(data.get("arguments") or data.get("parameters"))


def _system_reply(ctx: dict) -> str | None:
    """Respuesta fija cuando hay un registro pendiente de confirmar o recién guardado."""
    if (pendiente := ctx.get("confirmacion")) is not None:
        return pendiente.texto
    if (final := ctx.get("registro_final")) is not None:
        name, result = final
        return tools.confirmacion.result_reply(name, result, voz=bool(ctx.get("modo_voz")))
    return None


async def _run_tool(name: str, args: dict, ctx: dict) -> dict:
    """Ejecuta una herramienta y anota su mensaje (respaldo si el modelo no da texto)."""
    handler = tools.FUNCTION_MAP.get(name)
    if handler is None:
        result = {"ok": False, "mensaje": f"La acción '{name}' no está disponible."}
    else:
        try:
            result = await handler(args, ctx)
        except Exception as exc:  # noqa: BLE001
            log.exception("Error en herramienta %s", name)
            result = {"ok": False, "mensaje": f"Ocurrió un error al ejecutar la acción: {exc}"}
    log.info("tool %s args=%s -> %s", name, args, str(result)[:160])
    if result.get("ok") and result.get("mensaje"):
        ctx["last_tool_message"] = result["mensaje"]
    # Lo que devolvieron las herramientas es la evidencia contra la que se validan las respuestas.
    ctx.setdefault("evidencia", []).append(json.dumps(result, ensure_ascii=False, default=str))
    return result


# Se mantiene el nombre para main.py: ningún proveedor pudo responder.
LLMBusy = llm.LLMBusy

_SIN_REGISTRO = frozenset(tools.consultas.FUNCTIONS) | frozenset(tools.navegacion.FUNCTIONS)


async def _call_chat(messages: list[dict], api_key: str, schemas: list[dict] | None = None,
                     prioridad: int = llm.PRIORIDAD_CONSULTA) -> dict:
    """Llama al modelo: Groq (rotando claves y modelos, con cupo y cola) y, de respaldo, OpenRouter.

    `api_key` es la clave administrada desde el panel: se usa como respaldo y
    para contabilizar el presupuesto del día (shared/llm_budget).
    """
    # Se corta ANTES de la llamada si el presupuesto del día ya se agotó.
    budget.check(api_key)
    data = await llm.complete(messages, tools.TOOLS if schemas is None else schemas,
                              api_key=api_key, prioridad=prioridad)
    # Contabiliza tokens reales del día (input/output/caché) para el límite.
    budget.record(data.get("usage"), api_key)
    return data


def _history(history: list[dict] | None) -> list[dict]:
    """Últimos mensajes; los largos (listados ya mostrados) se recortan: el modelo no los necesita enteros."""
    recortados = []
    for h in (history or [])[-config.MAX_HISTORY:]:
        role, content = h.get("role"), str(h.get("content") or "")
        if role in ("user", "assistant") and content:
            if len(content) > config.MAX_HISTORY_CHARS:
                content = content[: config.MAX_HISTORY_CHARS].rstrip() + "…"
            recortados.append({"role": role, "content": content})
    return recortados


def _template_reply(llamadas: list[tuple[str, dict]], ctx: dict) -> str | None:
    """Si la ronda solo consultó o navegó (todo ok), la respuesta sale de plantillas, sin el modelo."""
    if not llamadas or any(n not in _SIN_REGISTRO or not r.get("ok") for n, r in llamadas):
        return None
    voz = bool(ctx.get("modo_voz"))
    textos = []
    for nombre, resultado in llamadas:
        if nombre in tools.consultas.FUNCTIONS:
            texto = plantillas.respuesta_consulta(nombre, resultado, voz=voz)
            if texto is None:
                return None
            textos.append(texto)
            plantillas.abrir_seccion(ctx, nombre)
    if not textos:  # solo navegó: "Abriendo la sección…" / "Ciudad cambiada a…"
        textos = [str(r.get("mensaje")) for _, r in llamadas if r.get("mensaje")]
    return "\n\n".join(textos) or None


_NO_INVENTES = ("(Instrucción del sistema: tu respuesta incluye datos que NO aparecen en la conversación ni en "
                "los resultados: {datos}. No inventes teléfonos, códigos, cifras ni enlaces. Responde de nuevo "
                "solo con datos reales; si no los tienes, dilo o consulta con tus funciones.)")
_NO_RESUMAS = ("(Instrucción del sistema: no escribas tú el resumen ni pidas confirmación. Llama AHORA la "
               "función de registro con TODOS los datos, ya corregidos; el sistema pedirá el «sí».)")
_ES_FALSO = ("(Instrucción del sistema: eso es FALSO: no has registrado nada y la plataforma no envía "
             "rescatistas. Si ya tienes descripción, teléfono y barrio, llama AHORA realizar_reporte con "
             "prioridad 'alta'; si falta alguno, pídelo en una pregunta corta. Recuerda el 123 / 119 y "
             "nunca digas que hay equipos en camino.)")
SIN_DATO = "No tengo ese dato confirmado en la plataforma. ¿Quieres que lo busque o que te lleve a la sección?"


def _evidencia(user_message: str, history: list[dict] | None, ctx: dict) -> str:
    partes = [user_message, *(str(h.get("content") or "") for h in history or []), *ctx.get("evidencia", [])]
    if ctx.get("pendiente_resumen"):
        partes.append(ctx["pendiente_resumen"])
    return "\n".join(partes)


LLAMA_123 = "Si hay riesgo para la vida, llama ya al 123 (bomberos 119)."


def _finish(reply: str, ctx: dict) -> dict:
    # Emergencia: el 123 se recuerda SIEMPRE, aunque el modelo lo olvide.
    if ctx.get("emergencia") and "123" not in reply:
        reply = f"{LLAMA_123} {reply}"
    if ctx.get("modo_voz"):
        reply = _plain_for_voice(reply)
    return {"reply": reply, "payload": ctx.get("payload") or {}}


def _nudge(messages: list[dict], reply: str, instruccion: str) -> None:
    messages.append({"role": "assistant", "content": reply})
    messages.append({"role": "user", "content": instruccion})


async def chat_with_tools(
    session_id: str,
    user_message: str,
    api_key: str,
    history: list[dict] | None = None,
    contexto: dict | None = None,
) -> dict:
    """Procesa un mensaje: confirmación, atajos sin modelo y, si hace falta, el modelo con herramientas."""
    contexto = contexto or {}
    ctx: dict = {
        "session_id": session_id,
        "ciudad": city_slug(contexto.get("ciudad")),
        "lat": contexto.get("lat"),
        "lng": contexto.get("lng"),
        "visitor_id": contexto.get("visitor_id"),
        "modo_voz": bool(contexto.get("modo_voz")),
        "payload": {},
    }

    # ── Confirmación de registros: «sí» guarda, «no» cancela (sin pasar por el modelo) ──
    confirmacion = tools.confirmacion
    pendiente = confirmacion.take_pending(session_id)
    respuesta = confirmacion.classify_reply(user_message)
    if pendiente and respuesta == "si":
        reply = await confirmacion.commit(pendiente, ctx)
        log.info("Registro %s confirmado por la persona", pendiente.tool)
        return {"reply": reply, "payload": ctx.get("payload") or {}}
    if pendiente and respuesta == "no":
        log.info("Registro %s cancelado por la persona", pendiente.tool)
        return {"reply": confirmacion.RESPUESTA_NO, "payload": {}}
    if pendiente:
        # Corrección u otra cosa: el modelo ve el resumen pendiente para rehacerlo con el cambio.
        ctx["pendiente_resumen"] = "\n".join(pendiente.lineas)
    elif respuesta == "si" and confirmacion.asked_confirmation(history):
        # El modelo escribió su propio resumen y la persona dijo «sí»: al llamar la función, se guarda.
        ctx["auto_confirm"] = True
    elif (atajo := await atajos.resolver(user_message, ctx)) is not None:
        # ── Atajos sin modelo: saludos, listados, navegación, preguntas frecuentes ──
        log.info("Atajo sin modelo para la sesión %s", session_id)
        return _finish(atajo.reply, ctx)

    ruta = router.enrutar(user_message, session_id, pendiente.tool if pendiente else None)
    ctx["emergencia"] = ruta.emergencia
    try:
        return await _model_loop(user_message, history, ctx, ruta, api_key)
    except LLMBusy as exc:
        log.warning("Modelo saturado (%s): modo degradado para la sesión %s", exc, session_id)
        if pendiente:
            confirmacion.restore_pending(session_id, pendiente)
        return degradado.respuesta(ruta)


async def _model_loop(user_message: str, history: list[dict] | None, ctx: dict,
                      ruta: router.Ruta, api_key: str) -> dict:
    confirmacion = tools.confirmacion
    messages: list[dict] = [{"role": "system", "content": build_system_prompt(ctx, ruta.herramientas)},
                            *_history(history), {"role": "user", "content": user_message}]
    log.info("Router: intenciones=%s herramientas=%d prioridad=%s",
             ",".join(ruta.intenciones) or "-", len(ruta.herramientas), ruta.prioridad)

    nudged = False
    for _round in range(config.MAX_TOOL_ROUNDS):
        data = await _call_chat(messages, api_key, ruta.schemas, ruta.prioridad)
        msg = data["choices"][0]["message"]

        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            reply = (msg.get("content") or "").strip()
            # El modelo escribió él mismo un resumen y pidió «sí/no» sin llamar la función:
            # se le insiste UNA vez para que la llame (el resumen debe armarlo el sistema con los datos exactos).
            if not nudged and confirmacion.imitates_confirmation(reply):
                nudged = True
                _nudge(messages, reply, _NO_RESUMAS)
                continue
            # Dice que reportó, alertó o que hay rescatistas en camino, pero NO se registró nada:
            # es falso (la plataforma no despacha rescates). Se le obliga a registrar o pedir datos.
            if not nudged and confirmacion.claims_unregistered_action(reply) and _system_reply(ctx) is None:
                nudged = True
                _nudge(messages, reply, _ES_FALSO)
                log.warning("El modelo afirmó una acción sin registrarla; se le pide registrarla")
                continue
            # A veces el modelo ESCRIBE la llamada como JSON en vez de ejecutarla: se ejecuta.
            if (text_call := _text_tool_call(reply)) is not None:
                result = await _run_tool(*text_call, ctx)
                reply = _system_reply(ctx) or _template_reply([(text_call[0], result)], ctx) or ""
            # Guardas: teléfonos, códigos o enlaces que no salen de la conversación ni de los resultados.
            if reply and (inventados := validacion.sin_respaldo(reply, _evidencia(user_message, history, ctx))):
                log.warning("Respuesta con datos sin respaldo: %s", inventados)
                if not nudged:
                    nudged = True
                    _nudge(messages, reply, _NO_INVENTES.format(datos=", ".join(inventados)))
                    continue
                reply = validacion.quitar_no_respaldado(reply, inventados) or SIN_DATO
            if not reply:
                # Sin texto del modelo (pasa tras navegar): se usa lo que hizo la última acción.
                reply = ctx.get("last_tool_message") or "¿En qué más te puedo ayudar?"
            return _finish(reply, ctx)

        messages.append(
            {
                "role": "assistant",
                "content": msg.get("content") or "",
                # En modo thinking hay que devolver el razonamiento cuando se
                # usan herramientas; si está desactivado viene ausente.
                **(
                    {"reasoning_content": msg["reasoning_content"]}
                    if msg.get("reasoning_content")
                    else {}
                ),
                "tool_calls": tool_calls,
            }
        )
        llamadas: list[tuple[str, dict]] = []
        for tc in tool_calls:
            fn = tc.get("function") or {}
            name = fn.get("name") or ""
            result = await _run_tool(name, _parse_args(fn.get("arguments")), ctx)
            llamadas.append((name, result))
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc.get("id") or "",
                    "content": json.dumps(result, ensure_ascii=False),
                }
            )
        # Un registro quedó pendiente (o se guardó): la respuesta la da el sistema, no el modelo,
        # para que el resumen y la pregunta «sí/no» (o el código) salgan siempre completos.
        if (reply := _system_reply(ctx)) is not None:
            return {"reply": reply, "payload": ctx.get("payload") or {}}
        # Solo consultó o navegó: la respuesta sale de plantillas con los datos reales (sin 2.ª llamada).
        if (reply := _template_reply(llamadas, ctx)) is not None:
            return _finish(reply, ctx)

    log.warning("Loop de herramientas agotado para %s", ctx.get("session_id"))
    return {
        "reply": "Lo siento, no pude completar la solicitud. Inténtalo de nuevo por favor.",
        "payload": ctx.get("payload") or {},
    }
