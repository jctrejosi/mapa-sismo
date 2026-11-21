"""Confirmación de registros con «sí» / «no» antes de subirlos a la plataforma.

Flujo (no depende de que el modelo recuerde los datos):
1. Cuando Sísmico llama una función de registro con los datos obligatorios, NO se guarda:
   queda PENDIENTE para esta sesión con los datos exactos, y se responde con el resumen
   y la pregunta «¿Está bien? Di sí para guardarlo o no para corregir».
2. En el siguiente mensaje de la persona:
   - «sí»  → se sube exactamente lo pendiente (sin pasar por el modelo) y se da el código.
   - «no»  → no se sube; se pregunta qué corregir.
   - otra cosa (p. ej. "el teléfono es otro") → la atiende el modelo, que vuelve a llamar
     la función con los datos corregidos (nuevo resumen).
Un pendiente solo vale para el turno siguiente: un «sí» a otra pregunta nunca guarda
nada por error.
"""
import logging
import time
import unicodedata
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Optional

from . import reportes
from .common import (
    CITY_LABELS,
    city_slug,
    ctx_city,
    listing_choice,
    listing_label,
    phone,
    place_in_text,
    remember,
    text,
    valid_phone,
)

log = logging.getLogger("bot.confirmacion")

PENDING_TTL_S = 15 * 60

TITULOS = {
    "realizar_reporte": "Reporte de necesidad",
    "ofrecer_ayuda": "Ofrecimiento de ayuda",
    "reportar_mascota": "Reporte de mascota",
    "reportar_danos": "Reporte de daños en vivienda",
    "ofrecer_vivienda": "Oferta de vivienda",
    "registrar_punto_apoyo": "Punto de apoyo",
    "crear_evento": "Evento",
    "ofrecerse_voluntario": "Inscripción como voluntario",
}

ETIQUETAS = {
    "descripcion": "Detalle", "tipo": "Tipo", "nombre": "Nombre", "telefono": "Teléfono",
    "ubicacion": "Lugar", "cantidad": "Cantidad", "prioridad": "Prioridad", "ciudad": "Ciudad",
    "direccion": "Dirección", "tipo_animal": "Animal", "estado": "Estado",
    "nombre_mascota": "Nombre de la mascota", "senas": "Señas", "lugar_visto": "Visto por última vez en",
    "tipo_inmueble": "Inmueble", "barrio": "Barrio", "nivel_percibido": "Nivel de daño",
    "habitado": "Sigue habitado", "cedula": "Cédula", "precio": "Precio", "capacidad": "Capacidad",
    "tiempo_disponible": "Disponible por", "sector": "Sector", "pin_punto_apoyo": "PIN del punto de apoyo",
    "titulo": "Título", "fecha_inicio": "Inicio", "fecha_fin": "Fin", "mensaje": "Mensaje",
}

PREGUNTA = "¿Está bien? Di «sí» para guardarlo o «no» para corregir."
RESPUESTA_NO = "De acuerdo, no lo guardé. ¿Qué dato quieres corregir?"

# Esquema (orden de campos y obligatorios) de cada función de registro.
SCHEMAS: dict[str, dict] = {t["function"]["name"]: t["function"]["parameters"] for t in reportes.TOOLS}


@dataclass(frozen=True)
class Pendiente:
    tool: str
    args: dict
    ctx: dict
    texto: str
    lineas: tuple[str, ...]
    creado: float


_PENDIENTES: dict[str, Pendiente] = {}


def take_pending(session_id: str) -> Optional[Pendiente]:
    """Saca (y olvida) el registro pendiente de la sesión, si sigue vigente."""
    pendiente = _PENDIENTES.pop(str(session_id or ""), None)
    if pendiente and time.monotonic() - pendiente.creado <= PENDING_TTL_S:
        return pendiente
    return None


def restore_pending(session_id: str, pendiente: Pendiente) -> None:
    """Devuelve un pendiente que se sacó pero no se pudo atender (p. ej. el modelo estaba saturado)."""
    _PENDIENTES.setdefault(str(session_id or ""), pendiente)


# ── Interpretar «sí» / «no» ──────────────────────────────────────────

def _norm(value: str) -> str:
    plain = unicodedata.normalize("NFD", value or "")
    plain = "".join(c for c in plain if unicodedata.category(c) != "Mn").lower()
    return " ".join("".join(c if c.isalnum() else " " for c in plain).split())


_SI_INICIO = {
    "si", "sip", "claro", "dale", "correcto", "confirmo", "confirmado", "ok", "okay", "listo",
    "perfecto", "exacto", "afirmativo", "hagale", "adelante", "vale", "bueno", "aja", "guardalo",
    "guarda", "guardar", "subelo", "sube", "registralo", "envialo", "genial",
}
_SI_FRASES = ("de acuerdo", "esta bien", "por supuesto", "eso es", "asi es", "todo bien", "todo correcto", "de una")
# Palabras que pueden acompañar a un «sí» sin cambiar su sentido ("sí, guárdalo por favor").
_SI_RELLENO = _SI_INICIO | {
    "por", "favor", "porfa", "sismico", "gracias", "que", "bien", "esta", "todo", "de", "acuerdo", "una",
    "asi", "es", "eso", "ya", "pues", "hazlo", "registra", "senor", "senora", "lo", "el", "reporte",
    "registro", "super", "muchas", "supuesto",
}
_NO_INICIO = {"no", "cancela", "cancelar", "cancelalo", "espera", "alto", "detente", "negativo", "incorrecto", "mal"}
_NO_FRASES = ("esta mal", "no esta bien", "no lo guardes", "no guardes")
_NO_RELLENO = {"no", "gracias", "por", "favor", "sismico", "lo", "guardes", "todavia", "aun", "espera", "mejor", "asi", "esta", "mal"}


def classify_reply(raw: str) -> Optional[str]:
    """'si' | 'no' | 'correccion' (un «no» con datos nuevos) | None (otra cosa)."""
    norm = _norm(raw)
    if not norm:
        return None
    words = norm.split()
    if words[0] in _NO_INICIO or norm.startswith(_NO_FRASES):
        extra = [w for w in words if w not in _NO_RELLENO and w not in _NO_INICIO]
        return "no" if not extra else "correccion"
    starts_yes = words[0] in _SI_INICIO or norm.startswith(_SI_FRASES)
    if starts_yes and len(words) <= 7 and not any(c.isdigit() for c in norm) and all(w in _SI_RELLENO for w in words):
        return "si"
    return None


def asked_confirmation(history: Optional[list[dict]]) -> bool:
    """¿El último mensaje de Sísmico pedía confirmar unos datos? (por si el modelo escribió su propio resumen)."""
    last = next((h.get("content") or "" for h in reversed(history or []) if h.get("role") == "assistant"), "")
    norm = _norm(last)
    keys = ("lo guardo", "guardarlo", "lo registro", "registrarlo", "confirmas", "confirma", "esta bien",
            "es correcto", "son correctos", "estan correctos", "lo subo")
    return "?" in last and any(k in norm for k in keys)


# ── Validación previa y resumen ──────────────────────────────────────

def precheck(name: str, args: dict, ctx: dict) -> Optional[dict]:
    """Lo mismo que exige cada función, sin guardar nada: si falla, Sísmico pide el dato."""
    faltan = [f for f in SCHEMAS[name].get("required", []) if args.get(f) in (None, "")]
    if faltan:
        return {"ok": False, "faltan": faltan, "mensaje": "Faltan datos; pídeselos al usuario: " + ", ".join(faltan)}
    if args.get("telefono") and not valid_phone(phone(args.get("telefono"))):
        return {"ok": False, "mensaje": "El teléfono no parece válido (debe tener 10 dígitos). Pídele que lo repita."}
    if name == "reportar_danos" and ctx_city(args, ctx) != "manizales":
        return {"ok": False, "mensaje": "El reporte de daños en viviendas solo está habilitado para Manizales."}
    if name == "ofrecerse_voluntario" and not listing_choice(ctx, args.get("opcion")):
        return {"ok": False, "mensaje": (
            "No sé a cuál registro se refiere: primero muestra una lista (ver_necesidades, ver_mascotas, "
            "buscar_en_plataforma…) y pregúntale qué número de opción elige.")}
    return None


def format_phone(value: Any) -> str:
    d = phone(value)
    if len(d) == 10:
        return f"{d[:3]} {d[3:6]} {d[6:8]} {d[8:]}"
    if len(d) == 7:
        return f"{d[:3]} {d[3:5]} {d[5:]}"
    return d


def _line(label: str, value: str) -> str:
    return f"{label}: {value}" + ("" if value.endswith((".", "?", "!")) else ".")


def summary_lines(name: str, args: dict, ctx: dict) -> list[str]:
    lines = []
    for key in SCHEMAS[name].get("properties", {}):
        value = args.get(key)
        if key == "opcion":
            lines.append(_line("Ayudar en", listing_label(ctx, value) or f"la opción {value} de la lista"))
            continue
        if value in (None, ""):
            continue
        if key == "telefono":
            shown = format_phone(value)
        elif key == "ciudad":
            shown = CITY_LABELS.get(city_slug(value), str(value))
        elif key == "habitado":
            shown = {"si": "sí", "no": "no", "evacuado": "evacuado"}.get(str(value), str(value))
        else:
            shown = text(value, 200)
        lines.append(_line(ETIQUETAS.get(key, key), shown))
    return lines


# Títulos femeninos ("de la oferta…"); el resto va con "del".
_FEMENINOS = {"ofrecer_vivienda", "ofrecerse_voluntario"}


def confirmation_text(name: str, lines: list[str]) -> str:
    articulo = "de la" if name in _FEMENINOS else "del"
    return "\n".join([f"Antes de guardarlo, revisa los datos {articulo} {TITULOS[name].lower()}:", *lines, PREGUNTA])


_FALSE_CLAIMS = (
    "en camino", "voy a reportar", "estoy activando", "ya active", "estoy alertando", "ya alerte",
    "ya reporte", "reporte tu situacion", "ya se envio", "enviaran ayuda", "van para alla", "ya notifique",
    "equipos de rescate ya", "los rescatistas ya", "queda reportado", "ya quedo reportado",
)


def claims_unregistered_action(reply: str) -> bool:
    """¿El modelo dice que reportó/alertó/envió ayuda? (solo es cierto si el sistema guardó algo)."""
    norm = _norm(reply)
    return any(k in norm for k in _FALSE_CLAIMS)


def imitates_confirmation(reply: str) -> bool:
    """¿El modelo está pidiendo él mismo la confirmación (en vez de llamar la función)?"""
    norm = _norm(reply)
    return any(k in norm for k in ("di si para guardarlo", "lo guardo", "para guardarlo o no", "di si o no", "confirmas los datos"))


# ── Preparar (pendiente) y guardar ───────────────────────────────────

_CTX_KEYS = ("session_id", "ciudad", "visitor_id", "lat", "lng", "modo_voz")


def _is_city(value: Any) -> bool:
    """'Manizales', 'Colombia'… no sirven como barrio: el reporte quedaría en el centro de la ciudad."""
    plain = _norm(str(value or "")).replace("barrio ", "")
    return plain in {_norm(c) for c in CITY_LABELS.values()} | set(CITY_LABELS) | {"colombia", "norte del valle"}


def _enrich(name: str, args: dict) -> dict:
    """Completa datos que vienen dentro del texto (p. ej. el barrio dicho en la descripción)
    y descarta una ciudad puesta como barrio, para que Sísmico pregunte el barrio real."""
    if name != "realizar_reporte":
        return args
    ubicacion = text(args.get("ubicacion"))
    if ubicacion and not _is_city(ubicacion):
        return args
    lugar = place_in_text(text(args.get("descripcion"), 300))
    return {**args, "ubicacion": lugar if lugar and not _is_city(lugar) else ""}


def preparer(name: str) -> Callable[[dict, dict], Awaitable[dict]]:
    """Versión de la función de registro que ve el modelo: valida y deja el registro pendiente."""

    async def prepare(args: dict, ctx: dict) -> dict:
        args = _enrich(name, args)
        if error := precheck(name, args, ctx):
            return error
        if ctx.get("auto_confirm"):
            # La persona ya dijo «sí» a un resumen que escribió el propio modelo: se guarda ya.
            result = await reportes.EXECUTORS[name](args, ctx)
            ctx["registro_final"] = (name, result)
            return result
        lines = summary_lines(name, args, ctx)
        pendiente = Pendiente(
            tool=name,
            args=dict(args),
            ctx={k: ctx.get(k) for k in _CTX_KEYS},
            texto=confirmation_text(name, lines),
            lineas=tuple(lines),
            creado=time.monotonic(),
        )
        _PENDIENTES[str(ctx.get("session_id") or "")] = pendiente
        ctx["confirmacion"] = pendiente
        remember(ctx, "confirmacion", {"tipo": TITULOS[name], "resumen": lines})
        return {"ok": True, "pendiente_confirmacion": True,
                "mensaje": "Aún NO está guardado: se mostró el resumen y se espera que la persona diga «sí» o «no»."}

    return prepare


def _spell(code: str) -> str:
    """Código para leer en voz alta: '9886' → '9 8 8 6'; 'DA361468' → 'D A 361 468'."""
    letters = "".join(c for c in code if c.isalpha())
    digits = "".join(c for c in code if c.isdigit())
    if not letters:
        return " ".join(digits)
    groups = [digits[i:i + 3] for i in range(0, len(digits), 3)]
    return " ".join([*letters, *groups])


def result_reply(name: str, result: dict, voz: bool) -> str:
    """Respuesta final tras intentar guardar (siempre dice el código si lo hay)."""
    if not result.get("ok"):
        motivo = str(result.get("mensaje") or "error desconocido").rstrip(".")
        return f"No pude guardarlo: {motivo}. ¿Quieres corregir algún dato e intentarlo de nuevo?"
    duplicado = str(result.get("mensaje", "")).startswith("Ya estaba registrado")
    if name == "ofrecerse_voluntario":
        base = "Listo, quedaste inscrito como voluntario. Quien hizo el reporte podrá contactarte."
    else:
        key = "radicado" if result.get("radicado") else "pin"
        code = str(result.get(key) or "")
        nombre = "número de radicado" if key == "radicado" else "código PIN"
        base = (f"Listo, quedó guardado. Tu {nombre} es {_spell(code) if voz else code}. "
                "Con él puedes editar o consultar tu registro en la página.")
    if duplicado:
        base = "Ese registro ya estaba guardado, no lo dupliqué. " + base.replace("Listo, quedó guardado. ", "")
    if result.get("ubicacion"):
        base += f" {result['ubicacion']}"
    return base


async def commit(pendiente: Pendiente, ctx: dict) -> str:
    """Sube exactamente lo que la persona confirmó y devuelve el mensaje con el código."""
    exec_ctx = {**pendiente.ctx, "payload": ctx.setdefault("payload", {})}
    try:
        result = await reportes.EXECUTORS[pendiente.tool](pendiente.args, exec_ctx)
    except Exception:  # noqa: BLE001 — la persona debe recibir una respuesta clara, no un 502
        log.exception("Error inesperado guardando %s", pendiente.tool)
        result = {"ok": False, "mensaje": "ocurrió un error inesperado al guardar"}
    return result_reply(pendiente.tool, result, voz=bool(ctx.get("modo_voz")))


FUNCTIONS = {name: preparer(name) for name in reportes.EXECUTORS}
