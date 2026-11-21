"""Proveedores del modelo de Anay, con rotación automática.

Orden (LLM_PROVIDERS, por defecto "groq,openrouter"):
- groq: cada combinación CLAVE × MODELO (GROQ_API_KEYS_BOT × GROQ_LLM_MODELS) tiene su
  propio límite gratuito (~8 000 tokens/min y una petición de Anay usa ~4 500). Cuando una
  llega al tope se pasa a la siguiente al instante, y esa "descansa" lo que indique Groq.
- openrouter: la configuración DEEPSEEK_* (API compatible con OpenAI).
Las claves nunca se registran completas: los logs muestran solo sus 4 últimos caracteres.
"""
import asyncio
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
MAX_WAIT_S = 8.0             # si todas están en pausa, se espera como mucho esto a la más próxima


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


def describe() -> list[dict]:
    """Estado de cada combinación (para /health), sin claves."""
    now = time.monotonic()
    return [{"proveedor": s.label, "en_pausa_s": max(0, round(_COOLDOWN.get(s.label, 0) - now))} for s in SLOTS]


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


async def _post(slot: Slot, messages: list[dict], tools: list[dict]) -> dict:
    body = {"model": slot.model, "messages": messages, "tools": tools, "temperature": 0.4,
            "max_tokens": slot.max_tokens, **dict(slot.extra)}
    async with httpx.AsyncClient(timeout=config.DEEPSEEK_TIMEOUT) as client:
        resp = await client.post(f"{slot.url}/chat/completions", json=body,
                                 headers={"Authorization": f"Bearer {slot.key}"})
    resp.raise_for_status()
    return resp.json()


async def complete(messages: list[dict], tools: list[dict], api_key: str | None = None) -> dict:
    """Pide una respuesta al primer proveedor disponible; si falla, pasa al siguiente.

    `api_key` es la clave administrada desde el panel: si viene, se usa para el
    proveedor de respaldo, así puede cambiarse en caliente sin reiniciar el bot.
    """
    slots = _slots_for(api_key)
    if not slots:
        raise RuntimeError(
            "No hay proveedor del modelo configurado (GROQ_API_KEYS_BOT, DEEPSEEK_API_KEY_BOT o la clave del panel)"
        )
    last_error = ""
    for vuelta in range(2):
        now = time.monotonic()
        available = [s for s in slots if _COOLDOWN.get(s.label, 0.0) <= now]
        if not available:
            wait = min(_COOLDOWN.get(s.label, 0.0) for s in slots) - now
            if vuelta == 0 and wait <= MAX_WAIT_S:
                log.info("Todos los proveedores en pausa; espero %.1fs", wait)
                await asyncio.sleep(max(wait, 0.2))
                continue
            break
        for slot in available:
            try:
                data = await _post(slot, messages, tools)
                log.info("Modelo respondió: %s", slot.label)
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
    raise LLMBusy(last_error or "sin proveedores disponibles")
