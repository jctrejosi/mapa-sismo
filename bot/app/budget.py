"""Presupuesto del bot Anay.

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

from shared import llm_budget as _budget  # noqa: E402

BudgetExceeded = _budget.BudgetExceeded


def check(api_key: str) -> None:
    _budget.check(api_key)


def record(api_key: str, usage: dict | None) -> dict:
    return _budget.record(api_key, usage)


def status(api_key: str) -> dict:
    return _budget.status(api_key)


def token_limit() -> int:
    return _budget.token_limit()
