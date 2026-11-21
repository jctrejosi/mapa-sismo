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
