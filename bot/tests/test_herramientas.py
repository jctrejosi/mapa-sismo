"""Pruebas de las herramientas contra el backend (registros, consultas, geocodificación).

Sin red: las peticiones HTTP se responden con httpx.MockTransport, así se ejercita
el código real de post / get_list / locate.
    cd bot && .venv/Scripts/python -m pytest -q
"""
import asyncio
import json

import httpx
import pytest

from app.tools import common, consultas, navegacion, reportes
from app.tools.common import save_listing

CTX = {"session_id": "s-tools", "ciudad": "manizales", "visitor_id": "v1", "payload": {}}


def run(coro):
    return asyncio.run(coro)


def ctx(**extra) -> dict:
    return {**CTX, "payload": {}, **extra}


class Backend:
    """Backend y geocodificador simulados: responde por (método, ruta) y guarda lo recibido."""

    def __init__(self, rutas: dict | None = None, geocoder: list | None = None):
        self.rutas = rutas or {}
        self.geocoder = geocoder if geocoder is not None else [{"lat": "5.06", "lon": "-75.49"}]
        self.recibido: list[tuple[str, str, dict]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "nominatim.openstreetmap.org":
            return httpx.Response(200, json=self.geocoder)
        path = request.url.path.removeprefix("/api")
        body = json.loads(request.content) if request.content else {}
        self.recibido.append((request.method, path, body))
        status, data = self.rutas.get((request.method, path), (200, []))
        if isinstance(data, Exception):
            raise data
        return httpx.Response(status, json=data)

    def cuerpo(self, metodo: str, ruta: str) -> dict:
        return next(b for m, p, b in self.recibido if m == metodo and p == ruta)


@pytest.fixture
def backend(monkeypatch):
    real = httpx.AsyncClient
    simulado = Backend()

    def cliente(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(simulado)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", cliente)
    reportes._DONE.clear()
    return simulado


# ── Registros ────────────────────────────────────────────────────────

def test_realizar_reporte_crea_sector_y_necesidad(backend):
    backend.rutas[("POST", "/sectores")] = (201, {"id": 4, "nombre": "Chipre"})
    backend.rutas[("POST", "/necesidades")] = (201, {"pin": "1234"})
    r = run(reportes.realizar_reporte({"descripcion": "Necesitamos agua", "telefono": "320 857 7123",
                                        "ubicacion": "barrio Chipre", "tipo": "agua", "prioridad": "media"}, ctx()))
    assert r["ok"] and r["pin"] == "1234" and r["sector"] == "Chipre"
    necesidad = backend.cuerpo("POST", "/necesidades")
    assert necesidad["sector_id"] == 4 and necesidad["telefono_reporta"] == "3208577123"
    assert necesidad["prioridad"] == "media" and necesidad["visitor_id"] == "v1"
    assert backend.cuerpo("POST", "/sectores")["lat"] == 5.06  # ubicado por el geocodificador


def test_realizar_reporte_reutiliza_un_sector_existente(backend):
    backend.rutas[("GET", "/sectores")] = (200, [{"id": 9, "nombre": "La Enea", "barrio": "La Enea"}])
    backend.rutas[("POST", "/necesidades")] = (201, {"pin": "5555"})
    r = run(reportes.realizar_reporte({"descripcion": "Faltan cobijas", "telefono": "3001112233",
                                        "ubicacion": "la enea"}, ctx()))
    assert r["ok"] and backend.cuerpo("POST", "/necesidades")["sector_id"] == 9
    assert not any(p == "/sectores" and m == "POST" for m, p, _ in backend.recibido)


def test_realizar_reporte_pide_lo_que_falta_y_valida_el_telefono(backend):
    assert run(reportes.realizar_reporte({"descripcion": "Agua"}, ctx()))["faltan"] == ["telefono"]
    assert "no parece válido" in run(reportes.realizar_reporte({"descripcion": "Agua", "telefono": "123"},
                                                                ctx()))["mensaje"]
    assert backend.recibido == []


def test_realizar_reporte_propaga_el_rechazo_del_backend(backend):
    backend.rutas[("POST", "/sectores")] = (400, {"message": "sector inválido"})
    r = run(reportes.realizar_reporte({"descripcion": "Agua", "telefono": "3001112233", "ubicacion": "X"}, ctx()))
    assert not r["ok"] and "sector inválido" in r["mensaje"]


def test_ofrecer_ayuda_normaliza_la_categoria(backend):
    backend.rutas[("POST", "/ofrecimientos")] = (201, {"pin": "7777"})
    r = run(reportes.ofrecer_ayuda({"nombre": "Ana", "telefono": "3001112233", "tipo": "cosas raras",
                                     "descripcion": "Ropa en el barrio La Enea"}, ctx()))
    assert r["ok"] and r["pin"] == "7777" and "según la dirección" in r["ubicacion"]
    assert backend.cuerpo("POST", "/ofrecimientos")["tipo"] == "Otros"


def test_ofrecer_ayuda_sin_tipo_lo_pide(backend):
    assert run(reportes.ofrecer_ayuda({"nombre": "Ana", "telefono": "3001112233"}, ctx()))["faltan"] == ["tipo"]


def test_reportar_mascota_usa_gps_si_no_ubica_la_direccion(backend):
    backend.geocoder = []
    backend.rutas[("POST", "/mascotas")] = (201, {"pin": "2222"})
    r = run(reportes.reportar_mascota({"nombre": "Luis", "telefono": "3001112233", "tipo_animal": "perro",
                                        "lugar_visto": "Chipre", "estado": "encontrado"},
                                       ctx(lat=5.1, lng=-75.4)))
    cuerpo = backend.cuerpo("POST", "/mascotas")
    assert r["ok"] and cuerpo["estado"] == "encontrado" and (cuerpo["lat"], cuerpo["lng"]) == (5.1, -75.4)


def test_reportar_mascota_sin_lugar_lo_pide(backend):
    r = run(reportes.reportar_mascota({"nombre": "Luis", "telefono": "3001112233", "tipo_animal": "gato"}, ctx()))
    assert r["faltan"] == ["lugar_visto"]


def test_reportar_danos_solo_en_manizales(backend):
    r = run(reportes.reportar_danos({"ciudad": "Pereira"}, ctx()))
    assert not r["ok"] and "Manizales" in r["mensaje"]


def test_reportar_danos_devuelve_radicado_y_valores_por_defecto(backend):
    backend.geocoder = []
    backend.rutas[("POST", "/danos")] = (201, {"radicado": "DA361468"})
    r = run(reportes.reportar_danos({"nombre": "Eva", "telefono": "3001112233", "tipo_inmueble": "casa",
                                      "direccion": "Calle 10 # 5", "barrio": "Chipre", "nivel_percibido": "raro"},
                                     ctx()))
    cuerpo = backend.cuerpo("POST", "/danos")
    assert r["radicado"] == "DA361468" and "centro de la ciudad" in r["ubicacion"]
    assert cuerpo["direccion"] == "Calle 10 # 5, Chipre"
    assert cuerpo["nivel_percibido"] == "moderado" and cuerpo["habitado"] == "si"


def test_reportar_danos_pide_direccion(backend):
    r = run(reportes.reportar_danos({"nombre": "Eva", "telefono": "3001112233", "tipo_inmueble": "casa"}, ctx()))
    assert r["faltan"] == ["direccion"]


def test_ofrecer_vivienda(backend):
    backend.rutas[("POST", "/viviendas")] = (201, {"pin": "3333"})
    r = run(reportes.ofrecer_vivienda({"nombre": "Eva", "telefono": "3001112233", "tipo": "alquiler"}, ctx()))
    assert r["pin"] == "3333" and backend.cuerpo("POST", "/viviendas")["tipo"] == "alquiler"
    assert run(reportes.ofrecer_vivienda({"telefono": "3001112233"}, ctx()))["faltan"] == ["nombre"]


def test_registrar_punto_apoyo_telefono_opcional(backend):
    backend.rutas[("POST", "/puntos-apoyo")] = (201, {"pin": "4444"})
    r = run(reportes.registrar_punto_apoyo({"nombre": "Albergue", "direccion": "Cra 23", "tipo": "Albergue"}, ctx()))
    cuerpo = backend.cuerpo("POST", "/puntos-apoyo")
    assert r["pin"] == "4444" and cuerpo["telefono"] is None and cuerpo["tipo"] == "Albergue"


def test_registrar_punto_apoyo_errores(backend):
    assert run(reportes.registrar_punto_apoyo({"nombre": "Albergue"}, ctx()))["faltan"] == ["direccion"]
    r = run(reportes.registrar_punto_apoyo({"nombre": "A", "direccion": "B", "telefono": "12"}, ctx()))
    assert "no parece válido" in r["mensaje"]


def test_crear_evento(backend):
    backend.rutas[("POST", "/eventos")] = (201, {"pin": "8888"})
    r = run(reportes.crear_evento({"pin_punto_apoyo": "1234", "titulo": "Entrega de mercados"}, ctx()))
    assert r["pin"] == "8888" and backend.cuerpo("POST", "/eventos")["punto_pin"] == "1234"
    assert run(reportes.crear_evento({"titulo": "x"}, ctx()))["faltan"] == ["pin_punto_apoyo"]


def test_crear_evento_backend_rechaza_pin(backend):
    backend.rutas[("POST", "/eventos")] = (404, {"error": "PIN no encontrado"})
    r = run(reportes.crear_evento({"pin_punto_apoyo": "0000", "titulo": "x"}, ctx()))
    assert not r["ok"] and "PIN no encontrado" in r["mensaje"]


def test_ofrecerse_voluntario_usa_el_id_real_de_la_lista(backend):
    backend.rutas[("POST", "/voluntarios")] = (201, {"id": 1})
    c = ctx()
    save_listing(c, [("necesidad", 92, "Agua"), ("mascota", 15, "Perro")])
    r = run(reportes.ofrecerse_voluntario({"nombre": "Ana", "telefono": "3001112233", "opcion": 2}, c))
    cuerpo = backend.cuerpo("POST", "/voluntarios")
    assert r["ok"] and (cuerpo["tabla"], cuerpo["registro_id"]) == ("mascotas_perdidas", 15)


def test_ofrecerse_voluntario_sin_lista_previa(backend):
    r = run(reportes.ofrecerse_voluntario({"nombre": "Ana", "telefono": "3001112233", "opcion": 1},
                                           ctx(session_id="sin-lista")))
    assert not r["ok"] and "primero muestra una lista" in r["mensaje"]


def test_no_duplica_el_mismo_registro_en_la_sesion(backend):
    backend.rutas[("POST", "/viviendas")] = (201, {"pin": "3333"})
    datos = {"nombre": "Eva", "telefono": "3001112233"}
    run(reportes.EXECUTORS["ofrecer_vivienda"](datos, ctx()))
    segundo = run(reportes.EXECUTORS["ofrecer_vivienda"](datos, ctx()))
    assert segundo["mensaje"].startswith("Ya estaba registrado")
    assert sum(1 for m, p, _ in backend.recibido if p == "/viviendas") == 1


# ── post / get_list: errores del backend ─────────────────────────────

def test_post_429_da_un_motivo_comprensible(backend):
    backend.rutas[("POST", "/x")] = (429, {})
    ok, data = run(common.post("/x", {}))
    assert not ok and "espera un minuto" in data["mensaje"]


def test_post_sin_conexion(backend):
    backend.rutas[("POST", "/x")] = (0, httpx.ConnectError("caído"))
    ok, data = run(common.post("/x", {}))
    assert not ok and "No pude conectar" in data["mensaje"]


def test_get_list_falla_sin_romper_el_chat(backend):
    backend.rutas[("GET", "/a")] = (500, {})
    backend.rutas[("GET", "/b")] = (0, httpx.ConnectError("caído"))
    backend.rutas[("GET", "/c")] = (200, {"no": "es una lista"})
    assert run(common.get_list("/a")) == run(common.get_list("/b")) == run(common.get_list("/c")) == []


# ── Consultas ────────────────────────────────────────────────────────

def test_buscar_ayuda_filtra_disponibles_y_numera(backend):
    backend.rutas[("GET", "/ofrecimientos")] = (200, [
        {"id": 1, "tipo": "Alimentos", "descripcion": "mercados", "estado": "disponible", "telefono_ofrece": "3001"},
        {"id": 2, "tipo": "Alimentos", "descripcion": "comida", "estado": "reservado"},
    ])
    backend.rutas[("GET", "/centros")] = (200, [{"nombre": "Cruz Roja", "direccion": "Cra 1"}])
    r = run(consultas.buscar_ayuda({"que_necesitas": "alimentos"}, ctx()))
    assert [o["opcion"] for o in r["ofrecimientos"]] == [1] and r["centros_acopio"][0]["nombre"] == "Cruz Roja"


def test_buscar_ayuda_sin_resultados(backend):
    r = run(consultas.buscar_ayuda({"que_necesitas": "helicóptero"}, ctx()))
    assert r["total"] == 0 and "helicóptero" in r["mensaje"]


def test_ver_necesidades_excluye_atendidas(backend):
    backend.rutas[("GET", "/necesidades")] = (200, [
        {"id": 1, "tipo": "Agua", "descripcion": "agua", "estado": "requiere"},
        {"id": 2, "tipo": "Agua", "descripcion": "agua", "estado": "atendida"},
    ])
    r = run(consultas.ver_necesidades({}, ctx()))
    assert r["total"] == 1 and r["resultados"][0]["opcion"] == 1


@pytest.mark.parametrize("funcion,ruta,fila,args", [
    (consultas.ver_puntos_apoyo, "/puntos-apoyo", {"id": 1, "nombre": "Albergue", "tipo": "Albergue"}, {}),
    (consultas.ver_eventos, "/eventos", {"id": 1, "titulo": "Brigada", "activo": True}, {}),
    (consultas.ver_noticias, "/noticias", {"id": 1, "titulo": "Aviso", "ciudad": None}, {}),
    (consultas.ver_viviendas, "/viviendas", {"id": 1, "tipo": "gratis", "estado": "disponible"}, {"tipo": "gratis"}),
    (consultas.ver_mascotas, "/mascotas", {"id": 1, "tipo_animal": "perro", "estado": "perdido"},
     {"estado": "perdido"}),
])
def test_listados(backend, funcion, ruta, fila, args):
    backend.rutas[("GET", ruta)] = (200, [fila])
    r = run(funcion(args, ctx()))
    assert r["ok"] and r["total"] == 1
    backend.rutas[("GET", ruta)] = (200, [])
    vacio = run(funcion(args, ctx()))
    assert vacio["total"] == 0 and "Manizales" in vacio["mensaje"]


def test_ver_estadisticas(backend):
    backend.rutas[("GET", "/stats")] = (200, {"total_sectores": 3})
    assert run(consultas.ver_estadisticas({}, ctx()))["total_sectores"] == 3
    backend.rutas[("GET", "/stats")] = (500, {})
    assert not run(consultas.ver_estadisticas({}, ctx()))["ok"]


def test_buscar_en_plataforma(backend):
    assert not run(consultas.buscar_en_plataforma({"texto": "a"}, ctx()))["ok"]
    backend.rutas[("GET", "/buscar")] = (200, [
        {"tabla": "necesidades", "id": 3, "tipo": "Necesidad", "titulo": "Agua", "ciudad": "manizales"},
        {"tabla": "mascotas_perdidas", "id": 4, "tipo": "Mascota", "titulo": "Perro", "ciudad": "cali"},
    ])
    r = run(consultas.buscar_en_plataforma({"texto": "agua", "ciudad": "Manizales"}, ctx()))
    assert r["total"] == 1 and r["resultados"][0]["titulo"] == "Agua"
    backend.rutas[("GET", "/buscar")] = (200, [])
    assert run(consultas.buscar_en_plataforma({"texto": "nada"}, ctx()))["total"] == 0


def test_consultar_radicado(backend):
    assert not run(consultas.consultar_radicado({}, ctx()))["ok"]
    backend.rutas[("GET", "/danos/DA1")] = (200, {"estado": "en revisión", "direccion": "Calle 1"})
    assert run(consultas.consultar_radicado({"radicado": "da 1"}, ctx()))["estado"] == "en revisión"
    backend.rutas[("GET", "/danos/DA2")] = (404, {})
    assert "No existe" in run(consultas.consultar_radicado({"radicado": "DA2"}, ctx()))["mensaje"]
    backend.rutas[("GET", "/danos/DA3")] = (500, {})
    assert "No pude" in run(consultas.consultar_radicado({"radicado": "DA3"}, ctx()))["mensaje"]


def test_ver_alerta_temprana(backend):
    assert run(consultas.ver_alerta_temprana({}, ctx()))["total"] == 0
    backend.rutas[("GET", "/co2/zonas")] = (200, [
        {"nombre": "Z1", "barrio": "Chipre", "ultima_lectura": {"nivel": "alto", "alerta_activa": True}},
        {"nombre": "Z2", "barrio": "Centro", "ultima_lectura": None},
    ])
    r = run(consultas.ver_alerta_temprana({}, ctx()))
    assert r["alertas_activas"] == 1 and len(r["zonas"]) == 2


# ── Navegación y utilidades ──────────────────────────────────────────

def test_navegacion_errores():
    assert not run(navegacion.ir_a_seccion({"seccion": "cocina"}, ctx()))["ok"]
    assert not run(navegacion.cambiar_ciudad({"ciudad": "Bogotá"}, ctx()))["ok"]
    c = ctx()
    assert run(navegacion.cambiar_ciudad({"ciudad": "Colombia"}, c))["ok"]
    assert c["payload"]["accion"] == {"tipo": "ciudad", "ciudad": "Colombia"}


@pytest.mark.parametrize("valor,slug", [("Quibdó", "quibdo"), ("norte del valle", "norte_valle"),
                                        ("", "manizales"), ("Bogotá", "manizales"), ("Colombia", "manizales")])
def test_city_slug(valor, slug):
    assert common.city_slug(valor) == slug


def test_candidatos_de_direccion_y_lugar_en_texto():
    candidatos = common._address_candidates("carrera 23 con calle 25, barrio Chipre")
    assert candidatos[0].startswith("carrera 23 # 25") and "Chipre" in candidatos
    assert common.place_in_text("llevo mercados por el barrio La Enea, mañana") == "barrio La Enea"
    assert common.place_in_text("sin lugares") == ""


def test_telefono_y_textos():
    assert common.phone("+57 310 381 7213") == "3103817213"
    assert common.short("x" * 300, 10).endswith("…") and len(common.short("x" * 300, 10)) == 10
    assert common.missing(a="1", b="") == {"ok": False, "faltan": ["b"],
                                          "mensaje": "Faltan datos; pídeselos al usuario: b"}
