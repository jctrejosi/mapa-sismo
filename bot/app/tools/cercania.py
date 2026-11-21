"""Herramienta de CERCANÍA: «¿dónde hay una farmacia cerca de mí?», «¿cuál es el albergue más cercano?».

Usa la ubicación que manda la app (contexto lat/lng) y le pide al backend la distancia por
CALLES (OSRM, `POST /api/rutas/cercanos`). Si OSRM no está disponible, ordena y responde por
línea recta y lo dice, para que el bot nunca invente un tiempo de viaje.

PRIVACIDAD (Ley 1581): la posición del usuario solo viaja al backend para calcular la ruta;
no se guarda ni se registra en logs.
"""
import math
from typing import Optional

import httpx

from .common import CITY_LABELS, CIUDAD_PROP, backend, ctx_city, fn, get_list, prop, remember, save_listing, short, text

MAX_RESULTADOS = 3
# El backend admite 25 destinos por consulta; se mandan los más cercanos en línea recta.
MAX_CANDIDATOS = 12
_R_TIERRA_M = 6_371_008.8


def _num(valor) -> Optional[float]:
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def _haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    (la1, lo1), (la2, lo2) = a, b
    p1, p2 = math.radians(la1), math.radians(la2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2
    return 2 * _R_TIERRA_M * math.asin(math.sqrt(h))


def _distancia_texto(metros: float) -> str:
    """Pensado para leerse en voz alta: «850 metros», «1,2 kilómetros»."""
    if metros < 1000:
        return f"{round(metros / 10) * 10} metros"
    km = metros / 1000
    return f"{round(km)} kilómetros" if km >= 10 else f"{km:.1f}".replace(".", ",") + " kilómetros"


def _duracion_texto(segundos: float) -> str:
    minutos = max(1, round(segundos / 60))
    return "1 minuto" if minutos == 1 else f"{minutos} minutos"


def _origen(ctx: dict) -> Optional[tuple[float, float]]:
    lat, lng = _num(ctx.get("lat")), _num(ctx.get("lng"))
    return (lat, lng) if lat is not None and lng is not None else None


async def _lugares(ciudad: str, buscar: str) -> list[dict]:
    """Puntos de apoyo y centros de acopio de la ciudad con coordenadas válidas."""
    puntos = await get_list("/puntos-apoyo", {"ciudad": ciudad})
    centros = await get_list("/centros", {"ciudad": ciudad})
    filas = [{**p, "_tipo": p.get("tipo") or "punto de apoyo", "_fuente": "punto_apoyo"} for p in puntos]
    filas += [{**c, "_tipo": "centro de acopio", "_fuente": "centro"} for c in centros if c.get("estado") != "cerrado"]
    claves = [t for t in buscar.lower().replace(",", " ").split() if len(t) > 2]
    salida = []
    for fila in filas:
        lat, lng = _num(fila.get("lat")), _num(fila.get("lng"))
        if lat is None or lng is None:
            continue
        pajar = f"{fila['_tipo']} {fila.get('nombre') or ''} {fila.get('direccion') or ''}".lower()
        if claves and not any(t in pajar for t in claves):
            continue
        salida.append({**fila, "_lat": lat, "_lng": lng})
    return salida


async def _por_calles(origen: tuple[float, float], candidatos: list[dict]) -> Optional[dict[str, dict]]:
    """Distancia y tiempo por calles de cada candidato; None si OSRM no está disponible."""
    cuerpo = {
        "origen": {"lat": origen[0], "lng": origen[1]},
        "destinos": [{"id": str(i), "lat": c["_lat"], "lng": c["_lng"]} for i, c in enumerate(candidatos)],
    }
    try:
        r = await backend("POST", "/rutas/cercanos", json=cuerpo)
    except httpx.HTTPError:
        return None
    if r.status_code != 200:
        return None
    try:
        filas = r.json().get("resultados", [])
    except (ValueError, AttributeError):
        return None
    return {str(f.get("id")): f for f in filas if isinstance(f, dict)}


async def lugar_mas_cercano(args: dict, ctx: dict) -> dict:
    origen = _origen(ctx)
    if origen is None:
        return {"ok": False, "sin_ubicacion": True,
                "mensaje": "No tengo la ubicación de la persona. Dile que active la ubicación del teléfono "
                           "(Ajustes de la app) y vuelva a preguntar, o que te diga su barrio."}
    ciudad = ctx_city(args, ctx)
    lugares = await _lugares(ciudad, text(args.get("que_buscas"), 80))
    if not lugares:
        return {"ok": True, "total": 0,
                "mensaje": f"No hay lugares registrados con ese criterio en {CITY_LABELS.get(ciudad, ciudad)}."}

    candidatos = sorted(lugares, key=lambda c: _haversine_m(origen, (c["_lat"], c["_lng"])))[:MAX_CANDIDATOS]
    rutas = await _por_calles(origen, candidatos)
    por_calles = rutas is not None

    medidos = []
    for i, c in enumerate(candidatos):
        directa = _haversine_m(origen, (c["_lat"], c["_lng"]))
        fila = (rutas or {}).get(str(i)) or {}
        metros, segundos = _num(fila.get("metros")), _num(fila.get("segundos"))
        calles = metros is not None and segundos is not None
        medidos.append({"c": c, "metros": metros if calles else directa, "segundos": segundos if calles else None,
                        "calles": calles})
    # Con rutas por calles manda el tiempo; las que OSRM no pudo calcular van después, por línea recta.
    medidos.sort(key=lambda m: (not m["calles"], m["segundos"] if m["calles"] else m["metros"]))
    top = medidos[:MAX_RESULTADOS]

    resultados = []
    for n, m in enumerate(top, start=1):
        c = m["c"]
        item = {"opcion": n, "nombre": c.get("nombre"), "tipo": c["_tipo"], "direccion": c.get("direccion"),
                "telefono": c.get("telefono"), "distancia": _distancia_texto(m["metros"]),
                "por_calles": m["calles"]}
        if m["segundos"] is not None:
            item["tiempo_en_carro"] = _duracion_texto(m["segundos"])
        resultados.append(item)
    save_listing(ctx, [(("punto_apoyo" if m["c"]["_fuente"] == "punto_apoyo" else None), m["c"].get("id"),
                        short(m["c"].get("nombre"), 90)) for m in top])
    remember(ctx, "cercanos", resultados)
    nota = ("Distancias y tiempos por calles (en carro)." if por_calles else
            "El servicio de rutas no está disponible: las distancias son en línea recta, aproximadas; "
            "no des tiempos de viaje.")
    return {"ok": True, "total": len(resultados), "resultados": resultados, "nota": nota}


FUNCTIONS = {"lugar_mas_cercano": lugar_mas_cercano}

TOOLS = [
    fn("lugar_mas_cercano",
       "Dice qué LUGAR queda MÁS CERCA de la persona (albergue, farmacia, hospital, centro de acopio…) con "
       "distancia y tiempo por calles. Úsala para 'qué hay cerca de mí', 'cuál es el albergue más cercano', "
       "'cómo llego a una farmacia'. Usa la ubicación del teléfono.",
       {"que_buscas": prop("Tipo o nombre del lugar (ej: 'albergue', 'farmacia', 'acopio'). Vacío = cualquiera."),
        "ciudad": CIUDAD_PROP}),
]
