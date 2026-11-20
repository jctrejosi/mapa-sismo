"""Clave de DeepSeek administrada desde el panel (con respaldo en el .env).

El panel admin guarda la clave en la base de datos. El bot y el ia-service la
piden al backend por un endpoint interno (`/api/internal/llm-key`), protegido
con un token compartido (`x-internal-token`), y la cachean unos segundos para
no consultar en cada mensaje.

Si el panel no ha guardado una clave (o el backend no responde), se usa la
clave del `.env` de cada servicio, que sigue funcionando como antes.
"""
from __future__ import annotations

import logging
import os
import time

import httpx

log = logging.getLogger("shared.llm_key")

# Cuántos segundos se reutiliza la respuesta del backend. Un cambio hecho en el
# panel se propaga a los servicios en menos de este tiempo.
CACHE_TTL = float(os.getenv("LLM_KEY_CACHE_TTL", "30"))
REQUEST_TIMEOUT = float(os.getenv("LLM_KEY_TIMEOUT", "2"))

_cached_key: str = ""
_cached_until: float = 0.0
_warned_forbidden = False


async def resolve_api_key(
    env_value: str,
    *,
    backend_url: str,
    token: str,
) -> str:
    """Devuelve la clave del panel o, si no hay, la del .env del servicio."""
    global _cached_key, _cached_until, _warned_forbidden

    now = time.monotonic()
    if now < _cached_until:
        return _cached_key or env_value

    # None = no se pudo consultar (error transitorio); "" = consultado y vacío.
    key: str | None = ""
    if backend_url and token:
        url = f"{backend_url.rstrip('/')}/api/internal/llm-key"
        try:
            async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT) as client:
                res = await client.get(url, headers={"x-internal-token": token})
            if res.status_code == 200:
                data = res.json()
                key = str((data or {}).get("api_key") or "").strip()
            elif res.status_code in (401, 403):
                # Token inválido: se deja de confiar en la clave del panel.
                if not _warned_forbidden:
                    _warned_forbidden = True
                    log.warning(
                        "El backend rechazó el token interno (INTERNAL_TOKEN/ADMIN_PASSWORD); "
                        "se usa la API key del .env"
                    )
            else:
                log.debug("El endpoint interno respondió %s", res.status_code)
                key = None
        except Exception as exc:  # noqa: BLE001
            log.debug("No se pudo consultar la API key administrada: %s", exc)
            key = None

    if key is None:
        # Error transitorio (backend caído): se conserva la última clave
        # conocida y se reintenta pronto en vez de caer al .env de inmediato.
        if _cached_key:
            _cached_until = now + min(CACHE_TTL, 10)
            return _cached_key
        key = ""

    _cached_key = key
    _cached_until = now + CACHE_TTL
    return key or env_value
