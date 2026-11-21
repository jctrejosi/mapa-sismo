"""Presupuesto diario de DeepSeek compartido por API key.

El objetivo es que una clave de DeepSeek no pueda ser usada sin límite, sin
importar por dónde entren las peticiones (bot Sísmico, clasificación de reportes u
otro servicio). Por eso el contador NO vive en un servicio concreto: vive en un
archivo JSON indexado por la **huella SHA-256 de la API key**. Cualquier
servicio que use la misma clave suma al mismo presupuesto.

- Nunca se guarda la clave en claro, solo su huella (primeros 16 hex).
- El archivo se bloquea con `flock` para que varios procesos puedan compartirlo.
- El día se reinicia a medianoche UTC.

Límites (el que se alcance primero):

1. `LLM_DAILY_BUDGET_USD` (por defecto `$0.20`): costo real acumulado.
2. `LLM_DAILY_TOKEN_LIMIT` (`0` = derivado del presupuesto): tope de tokens.
   Por defecto se deriva como presupuesto / precio de salida en hora pico,
   es decir, `$0.20 / $1.20 por 1M ≈ 166.667` tokens. Como el precio de salida
   es el más caro, ese tope garantiza por sí solo no pasar de `$0.20`.

Las variables `BOT_DAILY_*` / `BOT_USAGE_FILE` se aceptan como alias para no
romper configuraciones anteriores.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import tempfile
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

try:  # POSIX (el VPS y el desarrollo local)
    import fcntl
except ImportError:  # Windows
    fcntl = None  # type: ignore[assignment]

log = logging.getLogger("shared.llm_budget")

_thread_lock = threading.Lock()


class BudgetExceeded(RuntimeError):
    """La API key ya agotó el presupuesto del día."""


def _env(*names: str, default: str) -> str:
    for name in names:
        value = os.getenv(name)
        if value is not None and value.strip() != "":
            return value
    return default


# ── Configuración (una sola para todas las claves) ──────────────────────
DAILY_BUDGET_USD = float(
    _env("LLM_DAILY_BUDGET_USD", "BOT_DAILY_BUDGET_USD", default="0.20")
)
DAILY_TOKEN_LIMIT = int(
    _env("LLM_DAILY_TOKEN_LIMIT", "BOT_DAILY_TOKEN_LIMIT", default="0")
)
_DEFAULT_USAGE_FILE = Path(__file__).resolve().parent.parent / ".llm-usage.json"
USAGE_FILE = Path(
    _env("LLM_USAGE_FILE", "BOT_USAGE_FILE", default=str(_DEFAULT_USAGE_FILE))
)

# Tarifas oficiales deepseek-flash por 1M de tokens (USD).
# Fuente: https://api-docs.deepseek.com/quick_start/pricing
PRICE_HIT_OFFPEAK = float(_env("LLM_PRICE_HIT_OFFPEAK", "BOT_PRICE_HIT_OFFPEAK", default="0.003"))
PRICE_HIT_PEAK = float(_env("LLM_PRICE_HIT_PEAK", "BOT_PRICE_HIT_PEAK", default="0.006"))
PRICE_MISS_OFFPEAK = float(_env("LLM_PRICE_MISS_OFFPEAK", "BOT_PRICE_MISS_OFFPEAK", default="0.15"))
PRICE_MISS_PEAK = float(_env("LLM_PRICE_MISS_PEAK", "BOT_PRICE_MISS_PEAK", default="0.30"))
PRICE_OUTPUT_OFFPEAK = float(_env("LLM_PRICE_OUTPUT_OFFPEAK", "BOT_PRICE_OUTPUT_OFFPEAK", default="0.60"))
PRICE_OUTPUT_PEAK = float(_env("LLM_PRICE_OUTPUT_PEAK", "BOT_PRICE_OUTPUT_PEAK", default="1.20"))


# ── Utilidades de fecha, precio y archivo ───────────────────────────────
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> str:
    return _now().strftime("%Y-%m-%d")


def _is_peak(moment: datetime) -> bool:
    # Hora pico: 01:00–04:00 y 06:00–10:00 UTC, lunes a viernes. Los festivos
    # chinos no se consultan: tratarlos como pico es el caso conservador.
    if moment.weekday() >= 5:
        return False
    return 1 <= moment.hour < 4 or 6 <= moment.hour < 10


def _prices(moment: datetime) -> tuple[float, float, float]:
    """(cache hit, cache miss, salida) por 1M de tokens."""
    if _is_peak(moment):
        return PRICE_HIT_PEAK, PRICE_MISS_PEAK, PRICE_OUTPUT_PEAK
    return PRICE_HIT_OFFPEAK, PRICE_MISS_OFFPEAK, PRICE_OUTPUT_OFFPEAK


def fingerprint(api_key: str) -> str:
    """Huella estable de la clave; nunca se guarda la clave en claro."""
    return hashlib.sha256((api_key or "").encode("utf-8")).hexdigest()[:16]


def token_limit() -> int:
    if DAILY_TOKEN_LIMIT > 0:
        return DAILY_TOKEN_LIMIT
    return int(DAILY_BUDGET_USD / PRICE_OUTPUT_PEAK * 1_000_000)


def _empty_entry() -> dict:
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


def _normalize_entry(entry: dict) -> dict:
    base = _empty_entry()
    totals = entry.get("totals")
    if not isinstance(totals, dict):
        totals = {}
    for key, value in base["totals"].items():
        totals[key] = int(totals.get(key) or 0)
    return {
        "date": entry.get("date") or base["date"],
        "spent_usd": float(entry.get("spent_usd") or 0.0),
        "requests": int(entry.get("requests") or 0),
        "totals": totals,
    }


def _entry_for(state: dict, api_key: str) -> dict:
    """Devuelve (y reinicia si cambió el día) la entrada de esa key."""
    keys = state.setdefault("keys", {})
    if not isinstance(keys, dict):
        keys = {}
        state["keys"] = keys
    fp = fingerprint(api_key)
    entry = keys.get(fp)
    if not isinstance(entry, dict) or entry.get("date") != _today():
        entry = _empty_entry()
        keys[fp] = entry
    return entry


def _load() -> dict:
    path = USAGE_FILE
    if not path.exists():
        return {"keys": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        log.warning("No se pudo leer %s; se reinicia el consumo", path)
        return {"keys": {}}
    if not isinstance(data, dict) or not isinstance(data.get("keys"), dict):
        # Formato antiguo (un solo contador global): se descarta y se empieza
        # de cero, ya que ahora el estado es por API key.
        return {"keys": {}}
    return data


def _save(state: dict) -> None:
    path = USAGE_FILE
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


@contextmanager
def _locked():
    """Lock entre procesos (flock) o entre hilos (fallback Windows)."""
    path = USAGE_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    if fcntl is None:
        with _thread_lock:
            yield
        return
    lock_path = path.with_name(path.name + ".lock")
    with open(lock_path, "a+", encoding="utf-8") as fh:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def _cost(usage: dict, moment: datetime) -> float:
    hit = int(usage.get("prompt_cache_hit_tokens") or 0)
    prompt = int(usage.get("prompt_tokens") or 0)
    raw_miss = usage.get("prompt_cache_miss_tokens")
    # Sin desglose de caché se asume cache miss, que es el caso más caro.
    miss = int(raw_miss) if raw_miss is not None else max(prompt - hit, 0)
    output = int(usage.get("completion_tokens") or 0)

    price_hit, price_miss, price_output = _prices(moment)
    return (hit * price_hit + miss * price_miss + output * price_output) / 1_000_000


def _public_status(fp: str, entry: dict) -> dict:
    entry = _normalize_entry(entry)
    spent = float(entry["spent_usd"])
    used = int(entry["totals"]["total_tokens"])
    limit_tokens = token_limit()
    return {
        "api_key": fp,
        "date": entry["date"],
        "limit_usd": DAILY_BUDGET_USD,
        "spent_usd": round(spent, 6),
        "remaining_usd": round(max(DAILY_BUDGET_USD - spent, 0.0), 6),
        "token_limit": limit_tokens,
        "tokens_used": used,
        "tokens_remaining": max(limit_tokens - used, 0),
        "requests": int(entry["requests"]),
        "exhausted": spent >= DAILY_BUDGET_USD or used >= limit_tokens,
    }


def status(api_key: str) -> dict:
    """Consumo de hoy para esa API key."""
    fp = fingerprint(api_key)
    entry = _load().get("keys", {}).get(fp)
    if not isinstance(entry, dict) or entry.get("date") != _today():
        entry = _empty_entry()
    return _public_status(fp, entry)


def record(api_key: str, usage: dict | None) -> dict:
    """Suma el `usage` de una respuesta de DeepSeek al presupuesto de la key."""
    fp = fingerprint(api_key)
    if not usage:
        return status(api_key)

    moment = _now()
    cost = _cost(usage, moment)
    prompt = int(usage.get("prompt_tokens") or 0)
    completion = int(usage.get("completion_tokens") or 0)
    hit = int(usage.get("prompt_cache_hit_tokens") or 0)
    raw_miss = usage.get("prompt_cache_miss_tokens")
    miss = int(raw_miss) if raw_miss is not None else max(prompt - hit, 0)
    total = int(usage.get("total_tokens") or (prompt + completion))

    with _locked():
        state = _load()
        entry = _normalize_entry(_entry_for(state, api_key))
        entry["spent_usd"] = round(float(entry["spent_usd"]) + cost, 10)
        entry["requests"] = int(entry["requests"]) + 1
        entry["totals"]["prompt_tokens"] += prompt
        entry["totals"]["completion_tokens"] += completion
        entry["totals"]["cache_hit_tokens"] += hit
        entry["totals"]["cache_miss_tokens"] += miss
        entry["totals"]["total_tokens"] += total
        state["keys"][fp] = entry
        _save(state)
        return _public_status(fp, entry)


def check(api_key: str) -> None:
    """Lanza BudgetExceeded si esa API key ya agotó el presupuesto de hoy."""
    current = status(api_key)
    if current["exhausted"]:
        log.warning(
            "Presupuesto agotado para la clave %s: %.4f/%.2f USD, %d/%d tokens",
            current["api_key"],
            current["spent_usd"],
            current["limit_usd"],
            current["tokens_used"],
            current["token_limit"],
        )
        raise BudgetExceeded(
            "límite diario de uso alcanzado; vuelve mañana para seguir recibiendo ayuda"
        )
