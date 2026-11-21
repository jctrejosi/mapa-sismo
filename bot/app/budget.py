"""Presupuesto del bot Sísmico.

Delega en `shared.llm_budget`, que lleva una sola cuenta por **API key**. De
este modo el bot y cualquier otro servicio que use la misma clave (por ejemplo
la clasificación de reportes) comparten el mismo límite diario.

La clave se recibe por parámetro (no se lee de la configuración aquí) porque
puede venir del panel admin y cambiar en caliente.
"""
from __future__ import annotations

import sys
from pathlib import Path


def _bootstrap_shared() -> None:
    for parent in Path(__file__).resolve().parents:
        if (parent / "shared" / "llm_budget.py").is_file():
            if str(parent) not in sys.path:
                sys.path.insert(0, str(parent))
            return
    raise ImportError("No se encontró shared/llm_budget.py")


_bootstrap_shared()

# `config` va PRIMERO: carga bot/.env (load_dotenv). `shared.llm_budget` lee sus límites
# (LLM_DAILY_TOKEN_LIMIT, LLM_DAILY_BUDGET_USD, precios) al importarse; si se importa antes,
# ignora lo definido en bot/.env y usa los valores por defecto.
from . import config  # noqa: E402

from shared import llm_budget as _budget  # noqa: E402

BudgetExceeded = _budget.BudgetExceeded


def _key(api_key: str | None) -> str:
    """Clave efectiva: la administrada en el panel o, si no hay, la del entorno."""
    return api_key or config.BUDGET_KEY


def check(api_key: str | None = None) -> None:
    _budget.check(_key(api_key))


def record(usage: dict | None, api_key: str | None = None) -> dict:
    return _budget.record(_key(api_key), usage)


def status(api_key: str | None = None) -> dict:
    return _budget.status(_key(api_key))


def token_limit() -> int:
    return _budget.token_limit()
