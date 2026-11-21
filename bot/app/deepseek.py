"""Cliente del modelo (API compatible con OpenAI) con loop de function calling.

Las herramientas están en app/tools/ y el prompt de sistema en app/prompt.py.
"""
import json
import re
import logging

from . import budget, config, llm, tools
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
    return result


# Se mantiene el nombre para main.py: ningún proveedor pudo responder.
LLMBusy = llm.LLMBusy


async def _call_chat(messages: list[dict], api_key: str) -> dict:
    """Llama al modelo: Groq (rotando claves y modelos) y, de respaldo, DeepSeek/OpenRouter.

    `api_key` es la clave administrada desde el panel: se usa como respaldo y
    para contabilizar el presupuesto del día (shared/llm_budget).
    """
    # Se corta ANTES de la llamada si el presupuesto del día ya se agotó.
    budget.check(api_key)
    data = await llm.complete(messages, tools.TOOLS, api_key=api_key)
    # Contabiliza tokens reales del día (input/output/caché) para el límite.
    budget.record(data.get("usage"), api_key)
    return data


async def chat_with_tools(
    session_id: str,
    user_message: str,
    api_key: str,
    history: list[dict] | None = None,
    contexto: dict | None = None,
) -> dict:
    """Procesa un mensaje con el loop de function calling."""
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

    messages: list[dict] = [{"role": "system", "content": build_system_prompt(ctx)}]

    if history:
        for h in history[-config.MAX_HISTORY:]:
            role = h.get("role")
            content = h.get("content")
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})

    messages.append({"role": "user", "content": user_message})

    nudged = False
    for _round in range(config.MAX_TOOL_ROUNDS):
        data = await _call_chat(messages, api_key)
        msg = data["choices"][0]["message"]

        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            reply = (msg.get("content") or "").strip()
            # El modelo escribió él mismo un resumen y pidió «sí/no» sin llamar la función:
            # se le insiste UNA vez para que la llame (el resumen debe armarlo el sistema con los datos exactos).
            if not nudged and confirmacion.imitates_confirmation(reply):
                nudged = True
                messages.append({"role": "assistant", "content": reply})
                messages.append({"role": "user", "content": (
                    "(Instrucción del sistema: no escribas tú el resumen ni pidas confirmación. Llama AHORA la "
                    "función de registro con TODOS los datos, ya corregidos; el sistema pedirá el «sí».)")})
                continue
            # Dice que reportó, alertó o que hay rescatistas en camino, pero NO se registró nada:
            # es falso (la plataforma no despacha rescates). Se le obliga a registrar o pedir datos.
            if not nudged and confirmacion.claims_unregistered_action(reply) and _system_reply(ctx) is None:
                nudged = True
                messages.append({"role": "assistant", "content": reply})
                messages.append({"role": "user", "content": (
                    "(Instrucción del sistema: eso es FALSO: no has registrado nada y la plataforma no envía "
                    "rescatistas. Si ya tienes descripción, teléfono y barrio, llama AHORA realizar_reporte con "
                    "prioridad 'alta'; si falta alguno, pídelo en una pregunta corta. Recuerda el 123 / 119 y "
                    "nunca digas que hay equipos en camino.)")})
                log.warning("El modelo afirmó una acción sin registrarla; se le pide registrarla")
                continue
            # A veces el modelo ESCRIBE la llamada como JSON en vez de ejecutarla: se ejecuta.
            if (text_call := _text_tool_call(reply)) is not None:
                await _run_tool(*text_call, ctx)
                reply = _system_reply(ctx) or ""
            if not reply:
                # Sin texto del modelo (pasa tras navegar): se usa lo que hizo la última acción.
                reply = ctx.get("last_tool_message") or "¿En qué más te puedo ayudar?"
            if ctx.get("modo_voz"):
                reply = _plain_for_voice(reply)
            return {"reply": reply, "payload": ctx.get("payload") or {}}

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
        for tc in tool_calls:
            fn = tc.get("function") or {}
            result = await _run_tool(fn.get("name") or "", _parse_args(fn.get("arguments")), ctx)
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

    log.warning("Loop de herramientas agotado para %s", session_id)
    return {
        "reply": "Lo siento, no pude completar la solicitud. Inténtalo de nuevo por favor.",
        "payload": ctx.get("payload") or {},
    }
