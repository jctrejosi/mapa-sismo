"""Presupuesto del bot Anay.

Delega en `shared.llm_budget`, que lleva una sola cuenta por **API key**. De
este modo el bot y cualquier otro servicio que use la misma clave (por ejemplo
la clasificación de reportes) comparten el mismo límite diario.
"""
from __future__ import annotations

import sys
from pathlib import Path

from . import config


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


def check() -> None:
    _budget.check(config.DEEPSEEK_API_KEY)


def record(usage: dict | None) -> dict:
    return _budget.record(config.DEEPSEEK_API_KEY, usage)


def status() -> dict:
    return _budget.status(config.DEEPSEEK_API_KEY)


def token_limit() -> int:
    return _budget.token_limit()
