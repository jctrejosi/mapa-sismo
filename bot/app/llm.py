"""Proveedores del modelo de Sísmico, con rotación automática.

Orden (LLM_PROVIDERS, por defecto "groq,openrouter"):
- groq: cada combinación CLAVE × MODELO (GROQ_API_KEYS_BOT × GROQ_LLM_MODELS) tiene su
  propio límite gratuito (~8 000 tokens/min y una petición de Sísmico usa ~4 500). Cuando una
  llega al tope se pasa a la siguiente al instante, y esa "descansa" lo que indique Groq.
- openrouter: la configuración DEEPSEEK_* (API compatible con OpenAI).
Las claves nunca se registran completas: los logs muestran solo sus 4 últimos caracteres.

Planificador (para muchas personas a la vez):
- Cupo de tokens: Groq informa en cada respuesta cuántos tokens le quedan a esa combinación
  en el minuto (x-ratelimit-remaining-tokens) y cuándo se recarga. Cada petición se envía a
  una combinación que TIENE cupo para ella, en vez de chocar con el 429. Las peticiones en
  curso reservan su cupo, así varias simultáneas no se mandan a la misma combinación llena.
- Cola con prioridad: si no hay cupo en ninguna, se espera en orden de prioridad
  (emergencias primero, luego registros y por último consultas), con una espera máxima.
"""
import asyncio
import heapq
import itertools
import json
import logging
import re
import time
from dataclasses import dataclass, field

import httpx

from . import config

log = logging.getLogger("bot.llm")

# Pausas por tipo de fallo (segundos)
COOLDOWN_AUTH_S = 600        # clave inválida o sin saldo (401/402/403)
COOLDOWN_SERVER_S = 15       # caída pasajera o timeout
COOLDOWN_BAD_REQUEST_S = 60  # el modelo no acepta la petición (400/413)
COOLDOWN_DEFAULT_429_S = 20
POLL_S = 0.25                # cada cuánto revisa la cola si ya hay cupo
CHARS_POR_TOKEN = 3.2        # estimación del tamaño de la petición (español + JSON)
CUPO_UTIL = 0.95             # una petición mayor que esto del cupo total nunca cabría: se deja pasar

PRIORIDAD_EMERGENCIA, PRIORIDAD_REGISTRO, PRIORIDAD_CONSULTA = 0, 1, 2


class LLMBusy(Exception):
    """Ningún proveedor pudo responder (límites, saldo o caídas)."""


@dataclass(frozen=True)
class Slot:
    provider: str
    url: str
    key: str = field(repr=False)
    model: str = ""
    extra: tuple[tuple[str, object], ...] = ()
    max_tokens: int = 2000

    @property
    def label(self) -> str:
        return f"{self.provider}:{self.model}#…{self.key[-4:]}"


def _groq_extra(model: str) -> tuple[tuple[str, object], ...]:
    """Razonamiento corto: menos tokens del límite por minuto y respuestas más rápidas."""
    if model.startswith("openai/gpt-oss"):
        return (("reasoning_effort", "low"),)
    if model.startswith("qwen/"):
        return (("reasoning_effort", "none"),)
    return ()


def build_slots() -> list[Slot]:
    slots: list[Slot] = []
    for provider in config.LLM_PROVIDERS:
        if provider == "groq":
            # Primero cada modelo con todas las claves (el mejor modelo se agota antes de bajar al siguiente).
            for model in config.GROQ_LLM_MODELS:
                for key in config.GROQ_API_KEYS:
                    slots.append(Slot("groq", config.GROQ_API_URL, key, model, _groq_extra(model), config.GROQ_MAX_TOKENS))
        elif provider == "openrouter" and config.DEEPSEEK_API_KEY:
            thinking = {"type": "enabled" if config.DEEPSEEK_THINKING else "disabled"}
            slots.append(Slot("openrouter", config.DEEPSEEK_API_URL, config.DEEPSEEK_API_KEY, config.DEEPSEEK_MODEL,
                              (("thinking", thinking),), config.MAX_TOKENS))
    return slots


SLOTS: list[Slot] = build_slots()


def _dynamic_slot(api_key: str) -> Slot:
    """Proveedor de respaldo con la clave administrada desde el panel."""
    thinking = {"type": "enabled" if config.DEEPSEEK_THINKING else "disabled"}
    return Slot(
        "openrouter", config.DEEPSEEK_API_URL, api_key, config.DEEPSEEK_MODEL,
        (("thinking", thinking),), config.MAX_TOKENS,
    )


def _slots_for(api_key: str | None) -> list[Slot]:
    """Slots a usar: la clave del panel sustituye a la del entorno en el respaldo."""
    if not api_key:
        return SLOTS
    return [s for s in SLOTS if s.provider != "openrouter"] + [_dynamic_slot(api_key)]
_COOLDOWN: dict[str, float] = {}


@dataclass
class Cupo:
    """Tokens por minuto de una combinación (None = sin límite conocido, p. ej. OpenRouter)."""
    limite: int | None
    restantes: int | None
    recarga: float = 0.0     # instante (monotonic) en que el cupo vuelve a estar lleno
    reservados: int = 0      # tokens de peticiones en curso

    def libres(self, now: float) -> float:
        if self.restantes is None or self.limite is None:
            return float("inf")
        base = self.limite if now >= self.recarga else self.restantes
        return base - self.reservados

    def necesarios(self, tokens: int) -> int:
        return min(tokens, int((self.limite or tokens) * CUPO_UTIL))


_CUPOS: dict[str, Cupo] = {}
_ESPERANDO: list[tuple[int, int]] = []   # cola (prioridad, turno) de quienes esperan cupo
_TURNOS = itertools.count()


def _cupo(slot: Slot) -> Cupo:
    if slot.label not in _CUPOS:
        limite = config.GROQ_TPM_DEFAULT if slot.provider == "groq" else None
        _CUPOS[slot.label] = Cupo(limite, limite)
    return _CUPOS[slot.label]


def describe() -> list[dict]:
    """Estado de cada combinación (para /health), sin claves."""
    now = time.monotonic()
    estado = []
    for s in SLOTS:
        libres = _cupo(s).libres(now)
        estado.append({"proveedor": s.label, "en_pausa_s": max(0, round(_COOLDOWN.get(s.label, 0) - now)),
                       "tokens_libres": None if libres == float("inf") else int(libres)})
    return estado


def cola() -> int:
    """Peticiones esperando cupo en este momento."""
    return len(_ESPERANDO)


def estimar_tokens(messages: list[dict], tools: list[dict], max_tokens: int = 0) -> int:
    """Tokens que descontará la petición: entrada estimada + max_tokens (Groq cuenta ambos)."""
    chars = len(json.dumps(messages, ensure_ascii=False)) + len(json.dumps(tools, ensure_ascii=False))
    return int(chars / CHARS_POR_TOKEN) + max_tokens


_DURATION = re.compile(r"(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?")


def _parse_duration(value: str | None) -> float | None:
    """'7.66s' · '1m2.5s' · '250ms' · '12' → segundos."""
    if not value:
        return None
    try:
        return float(value)
    except ValueError:
        pass
    match = _DURATION.fullmatch(value.strip())
    if not match or not any(match.groups()):
        return None
    minutes, seconds, millis = (float(g) if g else 0.0 for g in match.groups())
    return minutes * 60 + seconds + millis / 1000


def _cooldown_for_429(resp: httpx.Response) -> float:
    h = resp.headers
    wait = (_parse_duration(h.get("retry-after"))
            or _parse_duration(h.get("x-ratelimit-reset-tokens"))
            or _parse_duration(h.get("x-ratelimit-reset-requests"))
            or COOLDOWN_DEFAULT_429_S)
    return min(max(wait, 1.0), 600.0)


def _cooldown_for(status: int, resp: httpx.Response) -> float | None:
    """Segundos de pausa para esa combinación, o None si el error no es del proveedor."""
    if status == 429:
        return _cooldown_for_429(resp)
    if status in (401, 402, 403):
        return COOLDOWN_AUTH_S
    if status in (400, 413, 422):
        return COOLDOWN_BAD_REQUEST_S
    if status in (408, 409, 425) or status >= 500:
        return COOLDOWN_SERVER_S
    return None


def _entero(value: str | None) -> int | None:
    try:
        return int(float(value)) if value not in (None, "") else None
    except ValueError:
        return None


def observar(slot: Slot, headers: httpx.Headers | dict) -> None:
    """Actualiza el cupo real con las cabeceras x-ratelimit-* de la respuesta."""
    now = time.monotonic()
    cupo = _cupo(slot)
    limite = _entero(headers.get("x-ratelimit-limit-tokens"))
    restantes = _entero(headers.get("x-ratelimit-remaining-tokens"))
    if restantes is not None:
        cupo.limite = limite or cupo.limite or restantes
        cupo.restantes = restantes
        cupo.recarga = now + (_parse_duration(headers.get("x-ratelimit-reset-tokens")) or 60.0)
    # Peticiones del DÍA agotadas: esa combinación descansa hasta que se renueven.
    if _entero(headers.get("x-ratelimit-remaining-requests")) == 0:
        espera = _parse_duration(headers.get("x-ratelimit-reset-requests")) or COOLDOWN_AUTH_S
        _COOLDOWN[slot.label] = max(_COOLDOWN.get(slot.label, 0.0), now + espera)


async def _post(slot: Slot, messages: list[dict], tools: list[dict]) -> dict:
    body = {"model": slot.model, "messages": messages, "tools": tools, "temperature": config.LLM_TEMPERATURE,
            "max_tokens": slot.max_tokens, **dict(slot.extra)}
    async with httpx.AsyncClient(timeout=config.DEEPSEEK_TIMEOUT) as client:
        resp = await client.post(f"{slot.url}/chat/completions", json=body,
                                 headers={"Authorization": f"Bearer {slot.key}"})
    observar(slot, resp.headers)
    resp.raise_for_status()
    return resp.json()


def _espera_max(prioridad: int) -> float:
    return {PRIORIDAD_EMERGENCIA: config.LLM_WAIT_EMERGENCIA_S,
            PRIORIDAD_REGISTRO: config.LLM_WAIT_REGISTRO_S}.get(prioridad, config.LLM_WAIT_CONSULTA_S)


def _disponible(slot: Slot, entrada: int, now: float) -> bool:
    if _COOLDOWN.get(slot.label, 0.0) > now:
        return False
    cupo = _cupo(slot)
    return cupo.libres(now) >= cupo.necesarios(entrada + slot.max_tokens)


def _cuando(slot: Slot, entrada: int, now: float) -> float:
    """Instante estimado en que la combinación tendrá cupo para la petición."""
    desde = max(now, _COOLDOWN.get(slot.label, 0.0))
    cupo = _cupo(slot)
    if cupo.libres(desde) >= cupo.necesarios(entrada + slot.max_tokens):
        return desde
    if cupo.reservados and cupo.recarga <= desde:
        return desde + 1.0  # lo ocupan peticiones en curso: se libera al terminar
    return max(cupo.recarga, desde)


async def _turno(slots: list[Slot], entrada: int, prioridad: int, limite: float) -> Slot | None:
    """Espera en la cola (por prioridad) hasta que una combinación tenga cupo; None si no llega a tiempo."""
    ticket = (prioridad, next(_TURNOS))
    heapq.heappush(_ESPERANDO, ticket)
    avisado = False
    try:
        while True:
            now = time.monotonic()
            if _ESPERANDO[0] == ticket:
                for slot in slots:
                    if _disponible(slot, entrada, now):
                        return slot
                if min(_cuando(s, entrada, now) for s in slots) > limite:
                    return None
            elif now > limite:
                return None
            if not avisado:
                avisado = True
                log.info("Sin cupo inmediato: en cola (prioridad %s, %s esperando)", prioridad, len(_ESPERANDO))
            await asyncio.sleep(POLL_S)
    finally:
        _ESPERANDO.remove(ticket)
        heapq.heapify(_ESPERANDO)


async def complete(
    messages: list[dict], tools: list[dict], api_key: str | None = None, prioridad: int = PRIORIDAD_CONSULTA,
) -> dict:
    """Pide una respuesta a la primera combinación CON CUPO; si falla, pasa a la siguiente.

    `api_key` es la clave administrada desde el panel: si viene, se usa para el
    proveedor de respaldo, así puede cambiarse en caliente sin reiniciar el bot.
    `prioridad` ordena la cola cuando no hay cupo (0 = emergencia).
    """
    slots = _slots_for(api_key)
    if not slots:
        raise RuntimeError(
            "No hay proveedor del modelo configurado (GROQ_API_KEYS_BOT, DEEPSEEK_API_KEY_BOT o la clave del panel)"
        )
    entrada = estimar_tokens(messages, tools)
    limite = time.monotonic() + _espera_max(prioridad)
    last_error = ""
    while True:
        slot = await _turno(slots, entrada, prioridad, limite)
        if slot is None:
            raise LLMBusy(last_error or "sin cupo en ningún proveedor")
        cupo = _cupo(slot)
        # Groq descuenta del cupo la entrada + max_tokens: eso se reserva mientras dura la petición.
        tokens = entrada + slot.max_tokens
        cupo.reservados += tokens
        try:
            data = await _post(slot, messages, tools)
            log.info("Modelo respondió: %s (~%s tokens reservados)", slot.label, tokens)
            return data
        except httpx.HTTPStatusError as exc:
            resp = exc.response
            pause = _cooldown_for(resp.status_code, resp)
            if pause is None:
                raise
            _COOLDOWN[slot.label] = time.monotonic() + pause
            last_error = f"{slot.label} HTTP {resp.status_code}"
            detail = resp.text[:160].replace("\n", " ") if resp.status_code in (400, 413, 422) else ""
            log.warning("%s: HTTP %s (pausa %.0fs) %s", slot.label, resp.status_code, pause, detail)
        except (httpx.TransportError, httpx.TimeoutException) as exc:
            _COOLDOWN[slot.label] = time.monotonic() + COOLDOWN_SERVER_S
            last_error = f"{slot.label} {type(exc).__name__}"
            log.warning("%s: %s (pausa %ss)", slot.label, type(exc).__name__, COOLDOWN_SERVER_S)
        finally:
            cupo.reservados -= tokens
