"""Control del gasto diario del bot en DeepSeek.

El bot acumula en un archivo JSON (por fecha UTC) los tokens que reporta la
API en `usage` y calcula el costo real con las tarifas de `deepseek-flash`.
Antes de cada llamada se verifica el presupuesto; si se agotó, se lanza
`BudgetExceeded` y la API responde 429.

Se aplican dos topes (el que se alcance primero):

1. `BOT_DAILY_BUDGET_USD` (por defecto $0.20): costo real acumulado.
2. `BOT_DAILY_TOKEN_LIMIT` (0 = derivado del presupuesto): tope de tokens.
   Por defecto se deriva como presupuesto / precio de salida en hora pico,
   es decir, $0.20 / $1.20 por 1M ≈ 166.667 tokens. Como el precio de salida
   es el más caro, ese tope garantiza por sí solo no pasar de $0.20.

El cálculo de costo usa las tarifas de hora pico o valle según el momento
(01:00–04:00 y 06:00–10:00 UTC, lunes a viernes). Los festivos chinos se
tratan como hora pico, que es el caso conservador.
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path

from . import config

log = logging.getLogger("bot.budget")

_lock = threading.Lock()


class BudgetExceeded(RuntimeError):
    """El consumo del día ya alcanzó el presupuesto configurado."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> str:
    return _now().strftime("%Y-%m-%d")


def _is_peak(moment: datetime) -> bool:
    if moment.weekday() >= 5:  # sábado/domingo: valle todo el día
        return False
    return 1 <= moment.hour < 4 or 6 <= moment.hour < 10


def _prices(moment: datetime) -> tuple[float, float, float]:
    """(cache hit, cache miss, salida) por 1M de tokens."""
    if _is_peak(moment):
        return (
            config.BOT_PRICE_HIT_PEAK,
            config.BOT_PRICE_MISS_PEAK,
            config.BOT_PRICE_OUTPUT_PEAK,
        )
    return (
        config.BOT_PRICE_HIT_OFFPEAK,
        config.BOT_PRICE_MISS_OFFPEAK,
        config.BOT_PRICE_OUTPUT_OFFPEAK,
    )


def token_limit() -> int:
    if config.BOT_DAILY_TOKEN_LIMIT > 0:
        return config.BOT_DAILY_TOKEN_LIMIT
    return int(config.BOT_DAILY_BUDGET_USD / config.BOT_PRICE_OUTPUT_PEAK * 1_000_000)


def _empty_state() -> dict:
    return {
        "date": _today(),
        "spent_usd": 0.0,
        "requests": 0,
        "totals": {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "cache_hit_tokens": 0,
            "cache_miss_tokens": 0,
            "total_tokens": 0,
        },
    }


def _usage_path() -> Path:
    return Path(config.BOT_USAGE_FILE)


def _load() -> dict:
    path = _usage_path()
    if not path.exists():
        return _empty_state()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        log.warning("No se pudo leer %s; se reinicia el consumo del día", path)
        return _empty_state()

    if data.get("date") != _today() or not isinstance(data.get("totals"), dict):
        return _empty_state()
    totals = data["totals"]
    for key in _empty_state()["totals"]:
        totals.setdefault(key, 0)
    data.setdefault("spent_usd", 0.0)
    data.setdefault("requests", 0)
    return data


def _save(state: dict) -> None:
    path = _usage_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(state, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _cost(usage: dict, moment: datetime) -> float:
    hit = int(usage.get("prompt_cache_hit_tokens") or 0)
    prompt = int(usage.get("prompt_tokens") or 0)
    raw_miss = usage.get("prompt_cache_miss_tokens")
    # Sin desglose de caché, se asume que todo el prompt fue cache miss
    # (el caso más caro).
    miss = int(raw_miss) if raw_miss is not None else max(prompt - hit, 0)
    output = int(usage.get("completion_tokens") or 0)

    price_hit, price_miss, price_output = _prices(moment)
    return (hit * price_hit + miss * price_miss + output * price_output) / 1_000_000


def record(usage: dict | None) -> dict:
    """Suma el `usage` de una respuesta de DeepSeek al consumo del día."""
    if not usage:
        return _load()

    moment = _now()
    cost = _cost(usage, moment)
    hit = int(usage.get("prompt_cache_hit_tokens") or 0)
    prompt = int(usage.get("prompt_tokens") or 0)
    raw_miss = usage.get("prompt_cache_miss_tokens")
    miss = int(raw_miss) if raw_miss is not None else max(prompt - hit, 0)
    total = int(usage.get("total_tokens") or (prompt + int(usage.get("completion_tokens") or 0)))

    with _lock:
        state = _load()
        state["spent_usd"] = round(float(state["spent_usd"]) + cost, 8)
        state["requests"] = int(state["requests"]) + 1
        totals = state["totals"]
        totals["prompt_tokens"] = int(totals["prompt_tokens"]) + prompt
        totals["completion_tokens"] = int(totals["completion_tokens"]) + int(
            usage.get("completion_tokens") or 0
        )
        totals["cache_hit_tokens"] = int(totals["cache_hit_tokens"]) + hit
        totals["cache_miss_tokens"] = int(totals["cache_miss_tokens"]) + miss
        totals["total_tokens"] = int(totals["total_tokens"]) + total
        _save(state)
        return state


def status() -> dict:
    """Estado del presupuesto para hoy (para /health y para bloquear)."""
    state = _load()
    spent = float(state["spent_usd"])
    used = int(state["totals"]["total_tokens"])
    limit_tokens = token_limit()
    return {
        "date": state["date"],
        "limit_usd": config.BOT_DAILY_BUDGET_USD,
        "spent_usd": round(spent, 6),
        "remaining_usd": round(max(config.BOT_DAILY_BUDGET_USD - spent, 0.0), 6),
        "token_limit": limit_tokens,
        "tokens_used": used,
        "tokens_remaining": max(limit_tokens - used, 0),
        "requests": int(state["requests"]),
        "exhausted": spent >= config.BOT_DAILY_BUDGET_USD or used >= limit_tokens,
    }


def check() -> None:
    """Lanza BudgetExceeded si el consumo de hoy ya agotó el presupuesto."""
    current = status()
    if current["exhausted"]:
        log.warning(
            "Presupuesto diario agotado: %.4f/%.2f USD, %d/%d tokens",
            current["spent_usd"],
            current["limit_usd"],
            current["tokens_used"],
            current["token_limit"],
        )
        raise BudgetExceeded(
            "El asistente alcanzó su límite diario de uso. "
            "Vuelve mañana para seguir recibiendo ayuda."
        )
