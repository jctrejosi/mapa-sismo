"""Utilidades compartidas por las herramientas de Sísmico.

El bot NO toca la base de datos: usa la API REST del backend NestJS, que ya
valida, guarda, genera los PIN y emite los eventos en tiempo real.
"""
import logging
import re
import time
import unicodedata
from typing import Any, Optional

import httpx

from .. import config

log = logging.getLogger("bot.tools")

# Centros por ciudad (cuando no se puede ubicar una dirección concreta)
CITY_CENTERS: dict[str, tuple[float, float]] = {
    "manizales": (5.0703, -75.5138),
    "riosucio": (5.4167, -75.7000),
    "pereira": (4.8133, -75.6961),
    "cali": (3.4516, -76.5320),
    "quibdo": (5.6942, -76.6583),
    "norte_valle": (3.9000, -76.0000),
    "armenia": (4.5339, -75.6811),
}

CITY_LABELS: dict[str, str] = {
    "manizales": "Manizales",
    "riosucio": "Riosucio",
    "pereira": "Pereira",
    "cali": "Cali",
    "quibdo": "Quibdó",
    "norte_valle": "Norte del Valle",
    "armenia": "Armenia",
}

GEOCODER_URL = "https://nominatim.openstreetmap.org/search"
# Cliente genérico (sin datos personales), como pide la política de Nominatim.
GEOCODER_HEADERS = {"User-Agent": "monitor-sismico-bot/1.0", "Accept-Language": "es"}


def _plain(value: str) -> str:
    """Minúsculas, sin tildes ni espacios extra."""
    norm = unicodedata.normalize("NFD", value or "")
    return "".join(c for c in norm if unicodedata.category(c) != "Mn").strip().lower()


def city_slug(value: Any, default: str = "manizales") -> str:
    """Normaliza 'Quibdó', 'norte del valle', 'Manizales'… al id del backend."""
    plain = _plain(str(value or "")).replace("-", " ")
    if not plain or plain == "colombia":
        return default
    if "norte" in plain and "valle" in plain:
        return "norte_valle"
    plain = plain.replace(" ", "_")
    return plain if plain in CITY_CENTERS else default


def ctx_city(args: dict, ctx: dict) -> str:
    return city_slug(args.get("ciudad") or ctx.get("ciudad"))


def text(value: Any, limit: int = 500) -> str:
    """Texto limpio y acotado (los argumentos vienen de un LLM)."""
    return " ".join(str(value or "").split())[:limit]


def short(value: Any, limit: int = 160) -> str:
    s = text(value, 2000)
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def phone(value: Any) -> str:
    """Solo dígitos; acepta '310 381 7213' o '+57 3103817213'."""
    digits = "".join(c for c in str(value or "") if c.isdigit())
    return digits[-10:] if len(digits) > 10 and digits.startswith("57") else digits


def valid_phone(value: str) -> bool:
    """Celular colombiano (10 dígitos, empieza por 3) o fijo de 7/10 dígitos."""
    return len(value) in (7, 10)


async def backend(method: str, path: str, **kwargs) -> httpx.Response:
    async with httpx.AsyncClient(timeout=config.BACKEND_TIMEOUT) as client:
        return await client.request(method, f"{config.BACKEND_URL}/api{path}", **kwargs)


async def get_list(path: str, params: Optional[dict] = None) -> list[dict]:
    """GET que devuelve una lista; [] si falla (las consultas no deben romper el chat)."""
    try:
        r = await backend("GET", path, params=params)
    except httpx.HTTPError as exc:
        log.warning("GET %s falló: %s", path, exc)
        return []
    if r.status_code != 200:
        log.warning("GET %s -> %s", path, r.status_code)
        return []
    data = r.json()
    return data if isinstance(data, list) else []


async def post(path: str, payload: dict) -> tuple[bool, dict]:
    """POST al backend. Devuelve (ok, datos) o (False, {'mensaje': motivo legible})."""
    try:
        r = await backend("POST", path, json=payload)
    except httpx.HTTPError as exc:
        log.warning("POST %s falló: %s", path, exc)
        return False, {"mensaje": "No pude conectar con la plataforma. Inténtalo de nuevo en un momento."}
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code >= 400:
        motivo = data.get("error") or data.get("message") or f"error {r.status_code}"
        if r.status_code == 429:
            motivo = "se han enviado muchos registros seguidos; espera un minuto e inténtalo de nuevo"
        return False, {"mensaje": f"La plataforma no aceptó el registro: {motivo}"}
    return True, data if isinstance(data, dict) else {"data": data}


# Muletillas habituales al decir un lugar que confunden al geocodificador
# ("lo vi por el barrio Chipre" → "Chipre").
_PLACE_FILLERS = re.compile(
    r"^(?:(?:en|por|cerca|cerca de|frente a|junto a|al lado de|lo vi|la vi|el|la|los|las|de|del)\s+)*"
    r"(?:(?:barrio|sector|vereda|conjunto|urbanizacion|urbanización|comuna|zona)\s+)?",
    re.IGNORECASE,
)


# "carrera 23 con calle 25" → "Carrera 23 # 25" (formato que entiende el geocodificador)
_INTERSECTION = re.compile(
    r"\b(carrera|cra|calle|cl|avenida|av|diagonal|transversal)\s*(\d+\w?)\s+con\s+(?:carrera|cra|calle|cl|avenida|av|diagonal|transversal)?\s*(\d+\w?)",
    re.IGNORECASE,
)


def _clean_place(value: str) -> str:
    value = _INTERSECTION.sub(lambda m: f"{m.group(1)} {m.group(2)} # {m.group(3)}", value)
    return _PLACE_FILLERS.sub("", value).strip(" ,.")


def _address_candidates(address: str) -> list[str]:
    """De lo más preciso a lo más general: dirección completa limpia, luego cada parte
    ('carrera 23 con calle 25, barrio Chipre' → '…', 'Carrera 23 # 25', 'Chipre')."""
    parts = [p for p in (s.strip() for s in address.split(",")) if p]
    raw = [_clean_place(address), address, *(_clean_place(p) for p in parts)]
    return [c for c in dict.fromkeys(raw) if c][:4]


# Lugar mencionado dentro de un texto libre ("…transporte por el barrio La Enea" → "barrio La Enea")
_PLACE_IN_TEXT = re.compile(
    r"\b((?:barrio|sector|vereda|urbanizaci[oó]n|conjunto|comuna|calle|carrera|avenida|diagonal|transversal)"
    r"\s+[\wÁÉÍÓÚÑáéíóúñ#°\- ]{2,40}?)(?=[,.;]|\s+(?:y|para|que|con|donde|desde|hasta)\b|$)",
    re.IGNORECASE,
)


def place_in_text(value: str) -> str:
    """Primer lugar reconocible dentro de un texto (vacío si no hay)."""
    match = _PLACE_IN_TEXT.search(value or "")
    return match.group(1).strip() if match else ""


async def locate(address: str, ciudad: str, ctx: dict, hint_text: str = "") -> tuple[float, float, str]:
    """Coordenadas para un registro: dirección dicha → lugar mencionado en `hint_text` →
    ubicación del usuario → centro de la ciudad.

    Devuelve (lat, lng, precision) con precision en {'direccion', 'gps', 'ciudad'}.
    """
    label = CITY_LABELS.get(ciudad, ciudad)
    address = address or place_in_text(hint_text)
    if address:
        try:
            async with httpx.AsyncClient(timeout=8, headers=GEOCODER_HEADERS) as client:
                for candidate in _address_candidates(address):
                    r = await client.get(
                        GEOCODER_URL,
                        params={"format": "json", "limit": 1, "countrycodes": "co",
                                "q": f"{candidate}, {label}, Colombia"},
                    )
                    hits = r.json() if r.status_code == 200 else []
                    if hits:
                        return float(hits[0]["lat"]), float(hits[0]["lon"]), "direccion"
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            log.info("Geocodificación fallida para %r: %s", address, exc)

    lat, lng = ctx.get("lat"), ctx.get("lng")
    if lat not in (None, "") and lng not in (None, ""):
        return float(lat), float(lng), "gps"
    center = CITY_CENTERS.get(ciudad, CITY_CENTERS["manizales"])
    return center[0], center[1], "ciudad"


def location_note(precision: str) -> str:
    if precision == "direccion":
        return "Quedó ubicado en el mapa según la dirección."
    if precision == "gps":
        return "Quedó ubicado en la ubicación actual del usuario."
    return "No se pudo ubicar la dirección exacta: quedó en el centro de la ciudad y se puede ajustar en la página con su código."


def missing(**fields: Any) -> Optional[dict]:
    """Si falta algún dato obligatorio, devuelve la respuesta para que Sísmico lo pida."""
    faltan = [name for name, value in fields.items() if not value]
    if not faltan:
        return None
    return {"ok": False, "faltan": faltan, "mensaje": "Faltan datos; pídeselos al usuario: " + ", ".join(faltan)}


def bad_phone(value: str) -> Optional[dict]:
    if valid_phone(value):
        return None
    return {"ok": False, "mensaje": "El teléfono no parece válido (debe tener 10 dígitos). Pídele que lo repita."}


def remember(ctx: dict, key: str, value: Any) -> None:
    """Datos para el frontend (payload de la respuesta)."""
    ctx.setdefault("payload", {})[key] = value


# ── Memoria corta por sesión: la última lista mostrada ────────────────
# Entre turnos el modelo solo ve el TEXTO de la conversación, no los ids de los
# resultados. Para "quiero ayudar con la primera" se guarda aquí la última lista
# (tipo + ids en orden) y la opción elegida se resuelve al id real.
_LISTINGS: dict[str, tuple[float, list[tuple[str, int, str]]]] = {}
_LISTING_TTL_S = 30 * 60
_LISTING_MAX_SESSIONS = 1000


def save_listing(ctx: dict, items: list[tuple[Any, ...]]) -> None:
    """Guarda la lista mostrada como [(tipo_registro, id[, etiqueta]), …] en el orden presentado.

    Se guardan TODAS las posiciones (aunque alguna no admita voluntariado) para que el
    número que oye el usuario coincida siempre con el registro guardado.
    """
    session = str(ctx.get("session_id") or "")
    clean = [
        (
            str(item[0] or ""),
            int(item[1]) if str(item[1]).isdigit() else 0,
            str(item[2]) if len(item) > 2 and item[2] else "",
        )
        for item in items
    ]
    if not session or not any(tipo and rid for tipo, rid, _ in clean):
        return
    now = time.monotonic()
    if len(_LISTINGS) >= _LISTING_MAX_SESSIONS:
        expired = [k for k, (ts, _) in _LISTINGS.items() if now - ts > _LISTING_TTL_S]
        for key in expired or list(_LISTINGS)[:100]:
            _LISTINGS.pop(key, None)
    _LISTINGS[session] = (now, clean)


def _listing_entry(ctx: dict, opcion: Any) -> Optional[tuple[str, int, str]]:
    entry = _LISTINGS.get(str(ctx.get("session_id") or ""))
    try:
        n = int(opcion)
    except (TypeError, ValueError):
        return None
    if not entry or time.monotonic() - entry[0] > _LISTING_TTL_S or not 1 <= n <= len(entry[1]):
        return None
    return entry[1][n - 1]


def listing_choice(ctx: dict, opcion: Any) -> Optional[tuple[str, int]]:
    """(tipo_registro, id) de la opción N (1 = la primera) de la última lista de esta sesión."""
    entry = _listing_entry(ctx, opcion)
    if not entry or not entry[0] or not entry[1]:
        return None
    return entry[0], entry[1]


def listing_label(ctx: dict, opcion: Any) -> str:
    """Texto legible de la opción N de la última lista (para el resumen de confirmación)."""
    entry = _listing_entry(ctx, opcion)
    return entry[2] if entry else ""


def fn(name: str, description: str, properties: dict, required: Optional[list[str]] = None) -> dict:
    """Esquema de herramienta (formato OpenAI / DeepSeek)."""
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties, "required": required or []},
        },
    }


def prop(description: str, enum: Optional[list[str]] = None, kind: str = "string") -> dict:
    p: dict[str, Any] = {"type": kind, "description": description}
    if enum:
        p["enum"] = enum
    return p


CIUDAD_PROP = prop("Ciudad (por defecto la del contexto del chat).", list(CITY_LABELS.values()))
