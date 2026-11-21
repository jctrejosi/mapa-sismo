"""Pruebas de la herramienta de cercanía (OSRM vía backend) sin red: httpx.MockTransport."""
import asyncio
import json

import httpx
import pytest

from app import router
from app.tools import cercania

ORIGEN = {"lat": 5.0703, "lng": -75.5138}
PUNTOS = [
    {"id": 1, "nombre": "Albergue Lejano", "tipo": "albergue", "direccion": "Calle 1", "telefono": "3001112233",
     "lat": "5.0900", "lng": "-75.5000"},
    {"id": 2, "nombre": "Farmacia Cercana", "tipo": "farmacia", "direccion": "Calle 2", "telefono": "3004445566",
     "lat": "5.0710", "lng": "-75.5140"},
    {"id": 3, "nombre": "Albergue Medio", "tipo": "albergue", "direccion": "Calle 3", "telefono": "3007778899",
     "lat": "5.0750", "lng": "-75.5100"},
]


def run(coro):
    return asyncio.run(coro)


def ctx(**extra) -> dict:
    return {"session_id": "s-cerca", "ciudad": "manizales", "payload": {}, **extra}


@pytest.fixture
def servidor(monkeypatch):
    estado = {"rutas": None, "pedido": None}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/api")
        if path == "/puntos-apoyo":
            return httpx.Response(200, json=PUNTOS)
        if path == "/centros":
            return httpx.Response(200, json=[])
        if path == "/rutas/cercanos":
            estado["pedido"] = json.loads(request.content)
            if estado["rutas"] is None:
                return httpx.Response(503, json={"message": "no disponible"})
            return httpx.Response(200, json={"proveedor": "osrm", "resultados": estado["rutas"]})
        return httpx.Response(404, json={})

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **k: real(*a, **{**k, "transport": httpx.MockTransport(handler)}))
    return estado


def test_sin_ubicacion_pide_activarla(servidor):
    r = run(cercania.lugar_mas_cercano({}, ctx()))
    assert r["ok"] is False and r["sin_ubicacion"] is True
    assert servidor["pedido"] is None


def test_con_osrm_ordena_por_tiempo_por_calles(servidor):
    # Los ids van en el orden de línea recta (0 = farmacia, 1 = medio, 2 = lejano). Por calles el
    # «medio» tarda menos que la farmacia.
    servidor["rutas"] = [
        {"id": "0", "metros": 900, "segundos": 300},
        {"id": "1", "metros": 700, "segundos": 120},
        {"id": "2", "metros": 4000, "segundos": 600},
    ]
    r = run(cercania.lugar_mas_cercano({}, ctx(**ORIGEN)))
    nombres = [x["nombre"] for x in r["resultados"]]
    assert r["ok"] and len(nombres) == 3
    assert nombres[0] == "Albergue Medio"
    assert r["resultados"][0]["tiempo_en_carro"] == "2 minutos"
    assert r["resultados"][0]["distancia"] == "700 metros"
    assert "por calles" in r["nota"]


def test_osrm_caido_cae_a_linea_recta_y_no_da_tiempos(servidor):
    r = run(cercania.lugar_mas_cercano({}, ctx(**ORIGEN)))
    assert r["ok"]
    assert r["resultados"][0]["nombre"] == "Farmacia Cercana"
    assert all("tiempo_en_carro" not in x and x["por_calles"] is False for x in r["resultados"])
    assert "línea recta" in r["nota"]


def test_filtra_por_tipo(servidor):
    r = run(cercania.lugar_mas_cercano({"que_buscas": "farmacia"}, ctx(**ORIGEN)))
    assert [x["nombre"] for x in r["resultados"]] == ["Farmacia Cercana"]


def test_sin_coincidencias_lo_dice(servidor):
    r = run(cercania.lugar_mas_cercano({"que_buscas": "veterinaria"}, ctx(**ORIGEN)))
    assert r["ok"] and r["total"] == 0


def test_manda_a_osrm_solo_origen_y_destinos(servidor):
    run(cercania.lugar_mas_cercano({}, ctx(**ORIGEN)))
    assert set(servidor["pedido"]) == {"origen", "destinos"}


def test_distancia_y_duracion_se_leen_bien_en_voz_alta():
    assert cercania._distancia_texto(850) == "850 metros"
    assert cercania._distancia_texto(1200) == "1,2 kilómetros"
    assert cercania._distancia_texto(12400) == "12 kilómetros"
    assert cercania._duracion_texto(20) == "1 minuto"


def test_el_router_ofrece_la_herramienta_en_preguntas_de_cercania():
    for frase in ("¿Dónde hay una farmacia cerca de mí?", "cuál es el albergue más cercano", "cómo llego al hospital"):
        assert "lugar_mas_cercano" in router.enrutar(frase).herramientas, frase
