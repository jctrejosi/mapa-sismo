"""Pruebas de la rotación de proveedores del modelo (sin red: se sustituye `_post`)."""
import asyncio

import httpx
import pytest

from app import llm

SLOTS = [
    llm.Slot("groq", "https://groq", "gsk_clave1_AAAA", "openai/gpt-oss-120b"),
    llm.Slot("groq", "https://groq", "gsk_clave2_BBBB", "openai/gpt-oss-120b"),
    llm.Slot("openrouter", "https://or", "sk-or_CCCC", "deepseek/deepseek-chat"),
]


def status_error(code: int, headers: dict | None = None) -> httpx.HTTPStatusError:
    req = httpx.Request("POST", "https://x")
    return httpx.HTTPStatusError(str(code), request=req, response=httpx.Response(code, headers=headers or {}, request=req))


@pytest.fixture(autouse=True)
def slots_de_prueba(monkeypatch):
    monkeypatch.setattr(llm, "SLOTS", list(SLOTS))
    monkeypatch.setattr(llm, "_COOLDOWN", {})
    monkeypatch.setattr(llm, "_CUPOS", {})
    monkeypatch.setattr(llm, "_ESPERANDO", [])


def fake_post(plan: dict[str, list]):
    """plan: label → lista de resultados (dict = respuesta, Exception = fallo) consumidos en orden."""
    usados: list[str] = []

    async def _post(slot, messages, tools):
        usados.append(slot.label)
        outcome = plan[slot.label].pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    return _post, usados


def test_429_pasa_a_la_siguiente_clave_y_la_deja_en_pausa(monkeypatch):
    post, usados = fake_post({SLOTS[0].label: [status_error(429, {"x-ratelimit-reset-tokens": "35.5s"})],
                              SLOTS[1].label: [{"ok": 2}]})
    monkeypatch.setattr(llm, "_post", post)
    assert asyncio.run(llm.complete([], [])) == {"ok": 2}
    assert usados == [SLOTS[0].label, SLOTS[1].label]
    pausa = llm.describe()[0]["en_pausa_s"]
    assert 30 <= pausa <= 36


def test_sin_saldo_402_salta_a_openrouter(monkeypatch):
    post, usados = fake_post({SLOTS[0].label: [status_error(402)], SLOTS[1].label: [status_error(401)],
                              SLOTS[2].label: [{"ok": "or"}]})
    monkeypatch.setattr(llm, "_post", post)
    assert asyncio.run(llm.complete([], [])) == {"ok": "or"}
    assert llm.describe()[0]["en_pausa_s"] >= 590  # clave sin saldo: pausa larga


def test_en_pausa_no_se_vuelve_a_intentar(monkeypatch):
    post, usados = fake_post({SLOTS[1].label: [{"ok": 1}]})
    monkeypatch.setattr(llm, "_post", post)
    llm._COOLDOWN[SLOTS[0].label] = float("inf")
    asyncio.run(llm.complete([], []))
    assert usados == [SLOTS[1].label]


def test_todos_fallan_lanza_llmbusy(monkeypatch):
    post, _ = fake_post({s.label: [status_error(503)] for s in SLOTS})
    monkeypatch.setattr(llm, "_post", post)
    monkeypatch.setattr(llm, "COOLDOWN_SERVER_S", 60)  # más que MAX_WAIT_S: no espera
    with pytest.raises(llm.LLMBusy):
        asyncio.run(llm.complete([], []))


def test_error_que_no_es_del_proveedor_se_propaga(monkeypatch):
    post, _ = fake_post({SLOTS[0].label: [status_error(404)]})
    monkeypatch.setattr(llm, "_post", post)
    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(llm.complete([], []))


@pytest.mark.parametrize("valor,segundos", [("7.66s", 7.66), ("1m2.5s", 62.5), ("250ms", 0.25), ("12", 12.0), (None, None)])
def test_parse_duration(valor, segundos):
    assert llm._parse_duration(valor) == segundos


def test_las_claves_no_aparecen_completas():
    assert SLOTS[0].label == "groq:openai/gpt-oss-120b#…AAAA"
    assert "clave1" not in repr(SLOTS[0])


def test_solo_openrouter_recibe_thinking(monkeypatch):
    monkeypatch.setattr(llm.config, "LLM_PROVIDERS", ["groq", "openrouter"])
    monkeypatch.setattr(llm.config, "GROQ_API_KEYS", ["gsk_x_1111"])
    monkeypatch.setattr(llm.config, "GROQ_LLM_MODELS", ["openai/gpt-oss-120b"])
    monkeypatch.setattr(llm.config, "DEEPSEEK_API_KEY", "sk-or_2222")
    slots = llm.build_slots()
    assert [s.provider for s in slots] == ["groq", "openrouter"]
    assert "thinking" not in dict(slots[0].extra) and dict(slots[0].extra)["reasoning_effort"] == "low"
    assert "thinking" in dict(slots[1].extra)


def test_presupuesto_usa_los_limites_de_bot_env():
    """Regresión: `shared.llm_budget` se importaba antes que `config` (que carga bot/.env)
    y se quedaba con los límites por defecto. Se comprueba en un proceso limpio: el valor
    que carga `config` desde el .env debe ser el que usa el presupuesto."""
    import subprocess
    import sys
    from pathlib import Path

    import os

    # load_dotenv simulado: el límite SOLO llega por el ".env", como en el bot real.
    codigo = (
        "import os, dotenv\n"
        "def falso_load_dotenv(*a, **k):\n"
        "    os.environ['LLM_DAILY_TOKEN_LIMIT'] = '123456'\n"
        "    return True\n"
        "dotenv.load_dotenv = falso_load_dotenv\n"
        "from app import budget\n"
        "from shared import llm_budget\n"
        "print(llm_budget.DAILY_TOKEN_LIMIT)\n"
    )
    # Sin variables LLM_* heredadas (pytest ya cargó bot/.env en este proceso).
    env = {k: v for k, v in os.environ.items() if not k.startswith("LLM_")}
    bot_dir = Path(__file__).resolve().parents[1]
    out = subprocess.run([sys.executable, "-c", codigo], cwd=bot_dir, env=env, capture_output=True, text=True, check=True)
    assert out.stdout.strip() == "123456"


# ── Planificador: cupo de tokens y cola con prioridad ────────────────

def test_observa_el_cupo_de_las_cabeceras_y_evita_la_combinacion_llena(monkeypatch):
    llm.observar(SLOTS[0], {"x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "300",
                            "x-ratelimit-reset-tokens": "40s"})
    post, usados = fake_post({SLOTS[1].label: [{"ok": 2}]})
    monkeypatch.setattr(llm, "_post", post)
    assert asyncio.run(llm.complete([{"role": "user", "content": "x" * 3000}], [])) == {"ok": 2}
    assert usados == [SLOTS[1].label]  # no se intentó la que no tenía cupo (no hubo 429)


def test_peticiones_simultaneas_reservan_cupo(monkeypatch):
    monkeypatch.setattr(llm, "SLOTS", SLOTS[:2])
    monkeypatch.setattr(llm.config, "GROQ_TPM_DEFAULT", 3000)
    usados: list[str] = []

    async def lento(slot, messages, tools):
        usados.append(slot.label)
        await asyncio.sleep(0.05)
        return {"ok": slot.label}

    monkeypatch.setattr(llm, "_post", lento)

    async def dos_a_la_vez():
        msg = [{"role": "user", "content": "x" * 3000}]  # ~940 tokens + max_tokens 2000
        return await asyncio.gather(llm.complete(msg, []), llm.complete(msg, []))

    asyncio.run(dos_a_la_vez())
    assert sorted(usados) == sorted([SLOTS[0].label, SLOTS[1].label])  # una en cada combinación


def test_sin_cupo_espera_y_atiende_primero_la_emergencia(monkeypatch):
    monkeypatch.setattr(llm, "SLOTS", SLOTS[:1])
    llm.observar(SLOTS[0], {"x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "0",
                            "x-ratelimit-reset-tokens": "0.6s"})
    orden: list[str] = []

    async def post(slot, messages, tools):
        orden.append(messages[0]["content"])
        return {"ok": True}

    monkeypatch.setattr(llm, "_post", post)

    async def escenario():
        consulta = asyncio.create_task(llm.complete([{"role": "user", "content": "consulta"}], [],
                                                    prioridad=llm.PRIORIDAD_CONSULTA))
        await asyncio.sleep(0.05)
        emergencia = asyncio.create_task(llm.complete([{"role": "user", "content": "emergencia"}], [],
                                                      prioridad=llm.PRIORIDAD_EMERGENCIA))
        await asyncio.gather(consulta, emergencia)

    asyncio.run(escenario())
    assert orden == ["emergencia", "consulta"]


def test_sin_cupo_a_tiempo_lanza_llmbusy(monkeypatch):
    monkeypatch.setattr(llm, "SLOTS", SLOTS[:1])
    llm.observar(SLOTS[0], {"x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "5m"})
    post, _ = fake_post({})
    monkeypatch.setattr(llm, "_post", post)
    with pytest.raises(llm.LLMBusy):
        asyncio.run(llm.complete([], []))
    assert llm.cola() == 0


def test_peticiones_del_dia_agotadas_pausan_la_combinacion():
    llm.observar(SLOTS[0], {"x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2m"})
    assert 110 <= llm.describe()[0]["en_pausa_s"] <= 120


def test_presupuesto_usa_la_clave_del_panel_o_la_del_entorno(monkeypatch):
    from app import budget

    llamadas: list[tuple] = []

    class Falso:
        def check(self, key): llamadas.append(("check", key))
        def record(self, key, usage): llamadas.append(("record", key, usage)); return {}
        def status(self, key): llamadas.append(("status", key)); return {}
        def token_limit(self): return 42

    monkeypatch.setattr(budget, "_budget", Falso())
    monkeypatch.setattr(budget.config, "BUDGET_KEY", "clave-entorno")
    budget.check("clave-panel")
    budget.record({"total_tokens": 5})
    budget.status(None)
    assert budget.token_limit() == 42
    assert llamadas == [("check", "clave-panel"), ("record", "clave-entorno", {"total_tokens": 5}),
                        ("status", "clave-entorno")]
