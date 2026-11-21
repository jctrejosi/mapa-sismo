"""Pruebas del ahorro de tokens y de las guardas contra alucinaciones.

Sin red: el modelo y el backend se sustituyen por dobles.
    cd bot && .venv/Scripts/python -m pytest -q
"""
import asyncio
import json

import pytest

from app import atajos, deepseek, plantillas, router, tools, validacion
from app.tools import confirmacion, consultas

PUNTOS = [
    {"id": 7, "nombre": "Albergue La Enea", "tipo": "Albergue", "direccion": "Cra 23 # 25", "telefono": "3103817213"},
    {"id": 8, "nombre": "Farmacia Central", "tipo": "Farmacia / Dispensario", "direccion": "Calle 10",
     "telefono": "3001112233"},
]


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def limpiar_estado():
    router._ULTIMAS.clear()
    confirmacion._PENDIENTES.clear()
    yield
    router._ULTIMAS.clear()
    confirmacion._PENDIENTES.clear()


@pytest.fixture
def backend_falso(monkeypatch):
    """Las consultas leen esta lista en vez del backend real."""
    async def get_list(path, params=None):
        return list(PUNTOS) if path == "/puntos-apoyo" else []

    monkeypatch.setattr(consultas, "get_list", get_list)


@pytest.fixture
def sin_modelo(monkeypatch):
    """Falla si alguien llama al modelo."""
    async def prohibido(*_a, **_k):
        raise AssertionError("no debía llamarse al modelo")

    monkeypatch.setattr(deepseek, "_call_chat", prohibido)


def chat(mensaje, historia=None, voz=False, session="s-efi"):
    return run(deepseek.chat_with_tools(session, mensaje, api_key="", history=historia or [],
                                        contexto={"ciudad": "Manizales", "modo_voz": voz}))


# ── Router: pocas herramientas por mensaje ───────────────────────────

@pytest.mark.parametrize("mensaje,esperada", [
    ("Perdí a mi perro en Chipre", "reportar_mascota"),
    ("Hay personas atrapadas en un derrumbe", "realizar_reporte"),
    ("Quiero donar ropa", "ofrecer_ayuda"),
    ("Tengo grietas en la casa", "reportar_danos"),
    ("Quiero ser voluntario", "ofrecerse_voluntario"),
])
def test_router_envia_solo_las_herramientas_del_tema(mensaje, esperada):
    ruta = router.enrutar(mensaje)
    assert esperada in ruta.herramientas
    assert len(ruta.herramientas) <= 6  # antes: las 21 en cada petición


def test_router_emergencia_tiene_prioridad_maxima():
    assert router.enrutar("Mi vecino está herido").prioridad == router.PRIORIDAD_EMERGENCIA
    assert router.enrutar("¿Qué eventos hay?").prioridad == router.PRIORIDAD_CONSULTA


def test_router_conserva_el_tema_cuando_la_respuesta_no_tiene_palabras_clave():
    router.enrutar("Perdí mi gato", session_id="s1")
    ruta = router.enrutar("En el barrio Chipre", session_id="s1")
    assert "reportar_mascota" in ruta.herramientas and len(ruta.herramientas) < len(tools.TOOLS)


def test_router_sin_pistas_ni_historia_envia_el_conjunto_general():
    assert router.enrutar("mmm", session_id="nueva").herramientas == router.GENERAL


def test_router_incluye_la_funcion_del_registro_pendiente():
    assert "realizar_reporte" in router.enrutar("el teléfono es otro", pendiente_tool="realizar_reporte").herramientas


def test_menos_tokens_que_antes():
    todas = len(json.dumps(tools.TOOLS))
    tema = len(json.dumps(router.enrutar("Perdí a mi perro").schemas))
    assert tema < todas / 3


# ── Atajos sin modelo ────────────────────────────────────────────────

def test_saludo_sin_modelo(sin_modelo):
    assert "Sísmico" in chat("Hola")["reply"]


def test_listado_sin_modelo_con_datos_reales(sin_modelo, backend_falso):
    r = chat("¿Qué albergues hay?")
    assert "Albergue La Enea" in r["reply"] and "310 381 72 13" in r["reply"]
    assert r["payload"]["accion"] == {"tipo": "navegar", "pagina": "puntos", "auto": True}


def test_navegacion_y_ciudad_sin_modelo(sin_modelo):
    assert chat("Llévame a mascotas")["payload"]["accion"] == {"tipo": "navegar", "pagina": "mascotas"}
    assert chat("Cambia a Pereira")["payload"]["accion"] == {"tipo": "ciudad", "ciudad": "Pereira"}


def test_pregunta_frecuente_sin_modelo(sin_modelo):
    assert "123" in chat("¿Cuáles son los números de emergencia?")["reply"]


@pytest.mark.parametrize("mensaje", [
    "Perdí mi perro, muéstrame las mascotas",
    "Qué hago si estoy atrapado tras el sismo",
    "Necesito agua",
    "Quiero reportar una mascota perdida",
])
def test_los_registros_y_emergencias_no_usan_atajos(mensaje):
    assert run(atajos.resolver(mensaje, {"session_id": "x", "ciudad": "manizales", "payload": {}})) is None


# ── Plantillas tras consultar: sin segunda llamada al modelo ─────────

def test_consulta_del_modelo_se_responde_con_plantilla(monkeypatch, backend_falso):
    llamadas = {"n": 0}

    async def modelo(messages, api_key="", *_a, **_k):
        llamadas["n"] += 1
        return {"choices": [{"message": {"content": "", "tool_calls": [{
            "id": "t1", "type": "function",
            "function": {"name": "ver_puntos_apoyo", "arguments": json.dumps({"buscar": "farmacia"})}}]}}]}

    monkeypatch.setattr(deepseek, "_call_chat", modelo)
    r = chat("Necesito saber dónde comprar medicinas cerca, por favor ayúdame con eso")
    assert llamadas["n"] == 1
    assert "Farmacia Central" in r["reply"] and "300 111 22 33" in r["reply"]


def test_plantilla_en_voz_lista_maximo_tres():
    filas = [{"opcion": i, "nombre": f"Punto {i}"} for i in range(1, 6)]
    texto = plantillas.respuesta_consulta("ver_puntos_apoyo", {"ok": True, "total": 5, "resultados": filas}, voz=True)
    assert "Punto 3" in texto and "Punto 4" not in texto and "2 más" in texto


# ── Guardas contra datos inventados ──────────────────────────────────

def test_detecta_telefono_inventado():
    assert validacion.sin_respaldo("Llama al 310 555 12 34", "nadie dio ese número") == ["3105551234"]


def test_acepta_telefono_de_la_conversacion():
    assert validacion.sin_respaldo("Tu teléfono es 301 999 8877", "mi número es 3019998877") == []


def test_detecta_pin_y_enlace_inventados():
    datos = validacion.sin_respaldo("Tu PIN es 4821, mira https://falso.co", "sin datos")
    assert "4821" in datos and "https://falso.co" in datos


def test_numeros_cortos_de_emergencia_no_se_marcan():
    assert validacion.sin_respaldo("Llama al 123 o al 119; somos 15 personas", "") == []


def test_dato_inventado_se_corrige_y_si_insiste_se_quita(monkeypatch):
    respuestas = iter(["El albergue atiende al 310 555 12 34.", "Puedes llamar al 310 555 12 34. ¿Algo más?"])

    async def modelo(messages, api_key="", *_a, **_k):
        return {"choices": [{"message": {"content": next(respuestas)}}]}

    monkeypatch.setattr(deepseek, "_call_chat", modelo)
    r = chat("Explícame cómo me puedo comunicar con el albergue que me recomendaste antes")
    assert "555" not in r["reply"]
    assert r["reply"] == "¿Algo más?"


# ── Modo degradado ───────────────────────────────────────────────────

def test_modelo_saturado_da_respuesta_util_y_no_pierde_el_pendiente(monkeypatch):
    async def saturado(*_a, **_k):
        raise deepseek.LLMBusy("sin cupo")

    monkeypatch.setattr(deepseek, "_call_chat", saturado)
    r = chat("Hay personas atrapadas en un derrumbe en Palermo")
    assert "123" in r["reply"] and r["payload"]["accion"]["pagina"] == "necesito_ayuda"

    pendiente = confirmacion.Pendiente("realizar_reporte", {}, {}, "¿Está bien?", ("Descripción: x.",), 1e18)
    confirmacion._PENDIENTES["s-efi"] = pendiente
    chat("cambia la descripción por otra cosa distinta")
    assert confirmacion._PENDIENTES.get("s-efi") is pendiente


def test_en_emergencia_siempre_se_recuerda_el_123(monkeypatch):
    async def modelo(messages, api_key="", *_a, **_k):
        return {"choices": [{"message": {"content": "¿Me das un teléfono de contacto?"}}]}

    monkeypatch.setattr(deepseek, "_call_chat", modelo)
    r = chat("Hay dos personas atrapadas bajo escombros en Chipre")
    assert r["reply"].startswith(deepseek.LLAMA_123)
