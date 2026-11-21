"""Pruebas de la confirmación «sí / no» de los registros de Sísmico.

Se ejecutan sin red: el modelo y el backend se sustituyen por dobles.
    cd bot && .venv/Scripts/python -m pytest -q
"""
import asyncio
import json

import pytest

from app import deepseek, tools
from app.tools import confirmacion, reportes
from app.tools.common import save_listing

DATOS_REPORTE = {"descripcion": "Necesitamos agua potable", "telefono": "301 999 8877", "tipo": "Agua",
                 "ubicacion": "La Enea"}


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def limpiar_estado():
    confirmacion._PENDIENTES.clear()
    reportes._DONE.clear()
    yield
    confirmacion._PENDIENTES.clear()
    reportes._DONE.clear()


@pytest.fixture
def backend_falso(monkeypatch):
    """Sustituye los ejecutores reales (POST al backend) y registra con qué datos se llamaron."""
    llamadas: list[tuple[str, dict]] = []

    def fake(name):
        async def executor(args, ctx):
            llamadas.append((name, dict(args)))
            if name == "reportar_danos":
                return {"ok": True, "mensaje": "ok", "radicado": "DA361468"}
            return {"ok": True, "mensaje": "ok", "pin": "9886"}
        return executor

    monkeypatch.setattr(reportes, "EXECUTORS", {name: fake(name) for name in reportes.EXECUTORS})
    return llamadas


# ── Interpretación de «sí» / «no» ─────────────────────────────────────

@pytest.mark.parametrize("texto", ["Sí", "si", "Sí.", "Sí, guárdalo", "Claro que sí", "Dale", "Correcto",
                                   "Está bien", "Ok, listo", "Sí señor", "De acuerdo", "Sí, por favor Sísmico"])
def test_reconoce_afirmaciones(texto):
    assert confirmacion.classify_reply(texto) == "si"


@pytest.mark.parametrize("texto", ["No", "no.", "No gracias", "Cancelar", "No lo guardes", "Espera"])
def test_reconoce_negaciones(texto):
    assert confirmacion.classify_reply(texto) == "no"


@pytest.mark.parametrize("texto", ["No, el teléfono es 3105551234", "No, es en el barrio Chipre"])
def test_un_no_con_datos_es_correccion(texto):
    assert confirmacion.classify_reply(texto) == "correccion"


@pytest.mark.parametrize("texto", ["Sí pero cambia el teléfono", "sí 3105551234", "¿Qué eventos hay?",
                                   "Necesitamos agua", ""])
def test_lo_demas_no_es_si_ni_no(texto):
    assert confirmacion.classify_reply(texto) is None


def test_detecta_resumen_escrito_por_el_modelo():
    historia = [{"role": "user", "content": "..."}, {"role": "assistant", "content": "Tu teléfono es 301. ¿Lo guardo?"}]
    assert confirmacion.asked_confirmation(historia)
    assert not confirmacion.asked_confirmation([{"role": "assistant", "content": "¿Quieres ver los eventos?"}])


# ── Validación y resumen ──────────────────────────────────────────────

def test_precheck_pide_lo_que_falta():
    error = confirmacion.precheck("realizar_reporte", {"descripcion": "agua"}, {"session_id": "s"})
    assert error and error["faltan"] == ["telefono", "ubicacion"]


def test_precheck_rechaza_telefono_invalido_y_danos_fuera_de_manizales():
    assert confirmacion.precheck("realizar_reporte", {"descripcion": "agua", "telefono": "123"}, {})
    danos = {"tipo_inmueble": "casa", "direccion": "cra 1", "nombre": "Ana", "telefono": "3001234567"}
    assert confirmacion.precheck("reportar_danos", danos, {"ciudad": "pereira"})
    assert confirmacion.precheck("reportar_danos", danos, {"ciudad": "manizales"}) is None


def test_resumen_formatea_telefono_y_etiqueta_de_voluntariado():
    lineas = confirmacion.summary_lines("realizar_reporte", DATOS_REPORTE, {})
    assert "Teléfono: 301 999 88 77." in lineas and lineas[0] == "Detalle: Necesitamos agua potable."
    ctx = {"session_id": "s"}
    save_listing(ctx, [("necesidad", 92, "Alimentos — Ancianato La Aurora")])
    lineas = confirmacion.summary_lines("ofrecerse_voluntario", {"opcion": 1, "nombre": "Ana", "telefono": "3204445566"}, ctx)
    assert "Ayudar en: Alimentos — Ancianato La Aurora." in lineas


def test_codigos_se_deletrean_en_voz():
    assert confirmacion._spell("9886") == "9 8 8 6"
    assert confirmacion._spell("DA361468") == "D A 361 468"


# ── Preparar → confirmar ──────────────────────────────────────────────

def test_preparar_no_guarda_y_deja_pendiente(backend_falso):
    ctx = {"session_id": "s1", "payload": {}}
    r = run(confirmacion.FUNCTIONS["realizar_reporte"](DATOS_REPORTE, ctx))
    assert r["pendiente_confirmacion"] and backend_falso == []
    assert "¿Está bien? Di «sí»" in ctx["confirmacion"].texto
    assert ctx["payload"]["confirmacion"]["tipo"] == "Reporte de necesidad"


def test_si_guarda_exactamente_lo_confirmado(backend_falso):
    run(confirmacion.FUNCTIONS["realizar_reporte"](DATOS_REPORTE, {"session_id": "s1", "payload": {}}))
    pendiente = confirmacion.take_pending("s1")
    respuesta = run(confirmacion.commit(pendiente, {"payload": {}, "modo_voz": True}))
    assert backend_falso == [("realizar_reporte", DATOS_REPORTE)]
    assert "código PIN es 9 8 8 6" in respuesta


def test_pendiente_solo_vale_un_turno(backend_falso):
    run(confirmacion.FUNCTIONS["ofrecer_vivienda"]({"nombre": "Ana", "telefono": "3001234567"}, {"session_id": "s2"}))
    assert confirmacion.take_pending("s2") is not None
    assert confirmacion.take_pending("s2") is None


def test_auto_confirm_guarda_directo(backend_falso):
    ctx = {"session_id": "s3", "auto_confirm": True, "payload": {}}
    run(confirmacion.FUNCTIONS["realizar_reporte"](DATOS_REPORTE, ctx))
    assert backend_falso and ctx["registro_final"][1]["pin"] == "9886"


# ── Conversación completa con un modelo simulado ─────────────────────

@pytest.fixture
def modelo_falso(monkeypatch):
    """El modelo siempre pide realizar_reporte con los datos de prueba; cuenta las llamadas."""
    llamadas = {"n": 0}

    async def fake_call_chat(messages, api_key="", *_args, **_kw):
        llamadas["n"] += 1
        return {"choices": [{"message": {"content": "", "tool_calls": [{
            "id": "t1", "type": "function",
            "function": {"name": "realizar_reporte", "arguments": json.dumps(DATOS_REPORTE)}}]}}]}

    monkeypatch.setattr(deepseek, "_call_chat", fake_call_chat)
    return llamadas


def chat(mensaje, historia=None, session="conv"):
    return run(deepseek.chat_with_tools(session, mensaje, api_key="", history=historia or [],
                                        contexto={"ciudad": "Manizales", "modo_voz": True}))


def test_conversacion_si_guarda(backend_falso, modelo_falso):
    primera = chat("Necesitamos agua en La Enea, mi teléfono es 301 999 8877")
    assert "¿Está bien?" in primera["reply"] and backend_falso == []
    assert modelo_falso["n"] == 1  # el resumen lo arma el sistema: no hay segunda llamada al modelo
    segunda = chat("Sí", [{"role": "assistant", "content": primera["reply"]}])
    assert backend_falso == [("realizar_reporte", DATOS_REPORTE)]
    assert "9 8 8 6" in segunda["reply"]
    assert modelo_falso["n"] == 1  # el «sí» no pasa por el modelo


def test_conversacion_no_cancela(backend_falso, modelo_falso):
    chat("Necesitamos agua")
    respuesta = chat("No")
    assert respuesta["reply"] == confirmacion.RESPUESTA_NO and backend_falso == []
    # El pendiente se descartó: un «sí» posterior a otra pregunta no guarda nada por sí solo.
    assert confirmacion.take_pending("conv") is None


def test_si_a_otra_pregunta_no_guarda(backend_falso, monkeypatch):
    async def responde_texto(messages, api_key="", *_args, **_kw):
        return {"choices": [{"message": {"content": "Perfecto, abro la sección."}}]}

    monkeypatch.setattr(deepseek, "_call_chat", responde_texto)
    respuesta = chat("Sí", [{"role": "assistant", "content": "¿Quieres que abra los eventos?"}])
    assert backend_falso == [] and "sección" in respuesta["reply"]


def test_herramientas_registradas():
    nombres = {t["function"]["name"] for t in tools.TOOLS}
    assert nombres == set(tools.FUNCTION_MAP)
    assert tools.FUNCTION_MAP["realizar_reporte"] is confirmacion.FUNCTIONS["realizar_reporte"]


def test_titulo_femenino_y_deteccion_de_imitacion():
    assert "de la oferta de vivienda" in confirmacion.confirmation_text("ofrecer_vivienda", [])
    assert "del reporte de mascota" in confirmacion.confirmation_text("reportar_mascota", [])
    assert confirmacion.imitates_confirmation("Teléfono: 310. ¿Está bien? Di «sí» para guardarlo o «no» para corregir.")
    assert not confirmacion.imitates_confirmation("Hay 3 albergues en Manizales.")


def test_si_el_modelo_imita_el_resumen_se_le_insiste_y_queda_pendiente(backend_falso, monkeypatch):
    respuestas = iter([
        {"choices": [{"message": {"content": "Teléfono: 301. ¿Está bien? Di «sí» para guardarlo o «no» para corregir."}}]},
        {"choices": [{"message": {"content": "", "tool_calls": [{"id": "t", "type": "function", "function": {
            "name": "realizar_reporte", "arguments": json.dumps(DATOS_REPORTE)}}]}}]},
    ])

    async def fake_call_chat(messages, api_key="", *_args, **_kw):
        return next(respuestas)

    monkeypatch.setattr(deepseek, "_call_chat", fake_call_chat)
    respuesta = chat("No, el teléfono es 301 999 8877")
    assert respuesta["reply"].startswith("Antes de guardarlo") and backend_falso == []
    assert respuesta["payload"]["confirmacion"]["tipo"] == "Reporte de necesidad"


def test_categorias_de_la_web_y_emergencias():
    assert reportes._tipo_necesidad("Alimentos", "se acabó la comida") == "Comida y agua"
    assert reportes._tipo_necesidad("", "5 personas atrapadas bajo escombros") == "Maquinaria y rescate"
    assert reportes._tipo_necesidad("Medicamentos", "") == "Servicios médicos"
    assert reportes._tipo_necesidad("Escombros", "") == "Escombros"


def test_necesidad_exige_barrio_y_lo_toma_de_la_descripcion(backend_falso):
    sin_barrio = {"descripcion": "Se nos acabó la comida", "telefono": "3208577123"}
    r = run(confirmacion.FUNCTIONS["realizar_reporte"](sin_barrio, {"session_id": "b1"}))
    assert r["faltan"] == ["ubicacion"]
    con_barrio_en_texto = {"descripcion": "Atrapados bajo escombros en el barrio Palermo", "telefono": "3208577123"}
    ctx = {"session_id": "b2", "payload": {}}
    run(confirmacion.FUNCTIONS["realizar_reporte"](con_barrio_en_texto, ctx))
    assert "Lugar: barrio Palermo." in ctx["confirmacion"].lineas


def test_detecta_promesas_falsas():
    assert confirmacion.claims_unregistered_action("Los equipos de rescate ya están en camino al barrio Palermo.")
    assert confirmacion.claims_unregistered_action("Voy a reportar tu situación de emergencia.")
    assert not confirmacion.claims_unregistered_action("Llama ya al 123. ¿En qué barrio estás?")


def test_promesa_falsa_obliga_a_registrar(backend_falso, monkeypatch):
    datos = {"descripcion": "5 personas atrapadas bajo escombros", "telefono": "3208577123",
             "ubicacion": "Palermo", "prioridad": "alta", "tipo": "Maquinaria y rescate"}
    respuestas = iter([
        {"choices": [{"message": {"content": "Llama al 123. Los equipos de rescate ya están en camino."}}]},
        {"choices": [{"message": {"content": "", "tool_calls": [{"id": "t", "type": "function", "function": {
            "name": "realizar_reporte", "arguments": json.dumps(datos)}}]}}]},
    ])

    async def fake_call_chat(messages, api_key="", *_args, **_kw):
        return next(respuestas)

    monkeypatch.setattr(deepseek, "_call_chat", fake_call_chat)
    respuesta = chat("Estoy atrapado bajo escombros en Palermo con 4 personas, mi número es 320 857 7123")
    assert respuesta["reply"].startswith("Antes de guardarlo") and "Prioridad: alta." in respuesta["reply"]
    assert "en camino" not in respuesta["reply"]


def test_una_ciudad_no_sirve_como_barrio(backend_falso):
    datos = {"descripcion": "Se nos acabó la comida", "telefono": "3208577125", "ubicacion": "Manizales"}
    r = run(confirmacion.FUNCTIONS["realizar_reporte"](datos, {"session_id": "c1"}))
    assert r["faltan"] == ["ubicacion"] and backend_falso == []
    ok = {**datos, "ubicacion": "La Enea"}
    ctx = {"session_id": "c2", "payload": {}}
    run(confirmacion.FUNCTIONS["realizar_reporte"](ok, ctx))
    assert "Lugar: La Enea." in ctx["confirmacion"].lineas
