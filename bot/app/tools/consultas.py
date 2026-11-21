"""Herramientas de CONSULTA: todo lo que la web permite ver, resumido para leer o escuchar.

Nunca se devuelven PIN (sirven para editar registros ajenos). Los resultados van
numerados ("opcion": 1, 2, 3…) y la sesión recuerda a qué registro corresponde cada
número, para que "quiero ayudar con la primera" apunte al registro correcto.
"""
from typing import Any, Callable, Optional

from .common import (
    CIUDAD_PROP,
    CITY_LABELS,
    backend,
    ctx_city,
    fn,
    get_list,
    prop,
    remember,
    save_listing,
    short,
    text,
)

MAX_ITEMS = 5

# tabla del backend → tipo de registro de ofrecerse_voluntario
TABLA_A_TIPO = {
    "necesidades": "necesidad",
    "ofrecimientos": "ofrecimiento",
    "mascotas_perdidas": "mascota",
    "viviendas": "vivienda",
    "reportes_danos": "danos",
    "eventos": "evento",
    "puntos_apoyo": "punto_apoyo",
}


def _label(item: dict) -> str:
    """'Alimentos — Adulto mayor necesita pañales…' (para el resumen de confirmación)."""
    titulo = item.get("titulo") or item.get("nombre") or item.get("tipo") or item.get("animal") or ""
    detalle = item.get("descripcion") or item.get("detalle") or item.get("senas") or item.get("lugar") or ""
    return short(f"{titulo} — {detalle}" if titulo and detalle else titulo or detalle, 90)


def _numbered(ctx: dict, rows: list[dict], items: list[dict], tipos: list[Optional[str]]) -> list[dict]:
    """Numera los resultados y recuerda (tipo, id, etiqueta) de cada uno para el voluntariado.

    Se guardan todas las posiciones (también las que no admiten voluntariado) para que
    "la segunda" sea siempre la segunda que oyó el usuario.
    """
    save_listing(ctx, [(t, r.get("id"), _label(item)) for t, r, item in zip(tipos, rows, items)])
    return [{"opcion": n, **item} for n, item in enumerate(items, start=1)]


def _tokens(query: str) -> list[str]:
    return [t for t in query.lower().replace(",", " ").split() if len(t) > 2]


def _matches(item: dict, query: str, fields: tuple[str, ...]) -> int:
    tokens = _tokens(query)
    if not tokens:
        return 1
    haystack = " ".join(str(item.get(f) or "") for f in fields).lower()
    return sum(1 for t in tokens if t in haystack)


def _top(items: list[dict], query: str, fields: tuple[str, ...]) -> list[dict]:
    scored = [(score, i) for i in items if (score := _matches(i, query, fields)) > 0]
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [i for _, i in scored[:MAX_ITEMS]]


def _listing(
    ctx: dict,
    key: str,
    ciudad: str,
    rows: list[dict],
    pick: Callable[[dict], dict],
    empty: str,
    tipo: Optional[str] = None,
) -> dict:
    items = _numbered(ctx, rows, [pick(r) for r in rows], [tipo] * len(rows))
    remember(ctx, key, items)
    if not items:
        return {"ok": True, "total": 0, "mensaje": empty.format(ciudad=CITY_LABELS.get(ciudad, ciudad))}
    return {"ok": True, "total": len(items), "resultados": items}


# ── Ayuda disponible (ofrecimientos + centros de acopio) ──────────────

async def buscar_ayuda(args: dict, ctx: dict) -> dict:
    que = text(args.get("que_necesitas"), 120)
    ciudad = ctx_city(args, ctx)
    ofrecimientos = [o for o in await get_list("/ofrecimientos", {"ciudad": ciudad}) if o.get("estado") == "disponible"]
    centros = (await get_list("/centros", {"ciudad": ciudad}))[:4]
    matches = _top(ofrecimientos, que, ("tipo", "descripcion"))
    resultado = {
        "ofrecimientos": _numbered(ctx, matches, [
            {"tipo": o.get("tipo"), "descripcion": short(o.get("descripcion")),
             "nombre": o.get("nombre_ofrece"), "telefono": o.get("telefono_ofrece")}
            for o in matches
        ], ["ofrecimiento"] * len(matches)),
        "centros_acopio": [
            {"nombre": c.get("nombre"), "direccion": c.get("direccion"), "telefono": c.get("telefono")} for c in centros
        ],
    }
    remember(ctx, "ayuda", resultado)
    if not matches and not centros:
        return {"ok": True, "total": 0,
                "mensaje": f"No hay ayudas registradas para '{que}' en {CITY_LABELS.get(ciudad, ciudad)}."}
    return {"ok": True, **resultado}


# ── Necesidades (para quien quiere ayudar) ────────────────────────────

async def ver_necesidades(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    pendientes = [n for n in await get_list("/necesidades", {"ciudad": ciudad}) if n.get("estado") != "atendida"]
    rows = _top(pendientes, text(args.get("buscar"), 120), ("tipo", "descripcion", "reportado_por"))
    return _listing(ctx, "necesidades", ciudad, rows, lambda n: {
        "tipo": n.get("tipo"), "descripcion": short(n.get("descripcion")),
        "prioridad": n.get("prioridad"), "estado": n.get("estado"),
        "reporta": n.get("reportado_por"), "telefono": n.get("telefono_reporta"),
    }, "No hay necesidades pendientes que coincidan en {ciudad}.", "necesidad")


# ── Puntos de apoyo, eventos, noticias, viviendas, mascotas ──────────

async def ver_puntos_apoyo(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    rows = _top(await get_list("/puntos-apoyo", {"ciudad": ciudad}), text(args.get("buscar"), 120),
                ("tipo", "nombre", "direccion"))
    return _listing(ctx, "puntos_apoyo", ciudad, rows, lambda p: {
        "nombre": p.get("nombre"), "tipo": p.get("tipo"),
        "direccion": p.get("direccion"), "telefono": p.get("telefono"),
    }, "No hay puntos de apoyo registrados que coincidan en {ciudad}.", "punto_apoyo")


async def ver_eventos(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    activos = [e for e in await get_list("/eventos", {"ciudad": ciudad}) if e.get("activo", True)]
    rows = _top(activos, text(args.get("buscar"), 120), ("titulo", "descripcion", "direccion"))
    return _listing(ctx, "eventos", ciudad, rows, lambda e: {
        "titulo": e.get("titulo"), "descripcion": short(e.get("descripcion")),
        "direccion": e.get("direccion"), "inicio": e.get("fecha_inicio"), "fin": e.get("fecha_fin"),
    }, "No hay eventos activos en {ciudad}.", "evento")


async def ver_noticias(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    rows = [n for n in await get_list("/noticias", {"ciudad": ciudad}) if n.get("ciudad") in (None, ciudad)]
    return _listing(ctx, "noticias", ciudad, rows[:MAX_ITEMS], lambda n: {
        "titulo": n.get("titulo"), "resumen": short(n.get("contenido"), 220), "fecha": n.get("fecha"),
    }, "No hay noticias publicadas para {ciudad}.")


async def ver_viviendas(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    tipo = args.get("tipo")
    rows = [v for v in await get_list("/viviendas", {"ciudad": ciudad})
            if v.get("estado") == "disponible" and (tipo not in ("gratis", "alquiler") or v.get("tipo") == tipo)]
    return _listing(ctx, "viviendas", ciudad, rows[:MAX_ITEMS], lambda v: {
        "tipo": v.get("tipo"), "precio": v.get("precio"), "capacidad": v.get("capacidad"),
        "sector": v.get("sector_referencia"), "descripcion": short(v.get("descripcion")),
        "contacto": v.get("nombre_ofrece"), "telefono": v.get("telefono_ofrece"),
    }, "No hay viviendas disponibles en {ciudad}.", "vivienda")


async def ver_mascotas(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    estado = args.get("estado")
    rows = [m for m in await get_list("/mascotas", {"ciudad": ciudad})
            if estado not in ("perdido", "encontrado") or m.get("estado") == estado]
    rows = _top(rows, text(args.get("buscar"), 120), ("tipo_animal", "nombre", "senas", "lugar_visto"))
    return _listing(ctx, "mascotas", ciudad, rows, lambda m: {
        "animal": m.get("tipo_animal"), "nombre": m.get("nombre"),
        "senas": short(m.get("senas")), "lugar": m.get("lugar_visto"), "estado": m.get("estado"),
        "fecha": m.get("fecha_visto"),
    }, "No hay mascotas reportadas que coincidan en {ciudad}.", "mascota")


# ── Impacto, buscador global, radicado de daños y alerta temprana ─────

async def ver_estadisticas(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    r = await backend("GET", "/stats", params={"ciudad": ciudad})
    if r.status_code != 200:
        return {"ok": False, "mensaje": "No pude consultar las estadísticas ahora."}
    stats = r.json()
    remember(ctx, "estadisticas", stats)
    return {"ok": True, "ciudad": CITY_LABELS.get(ciudad, ciudad), **stats}


async def buscar_en_plataforma(args: dict, ctx: dict) -> dict:
    q = text(args.get("texto"), 120)
    if len(q) < 2:
        return {"ok": False, "mensaje": "Pregúntale qué quiere buscar."}
    r = await backend("GET", "/buscar", params={"q": q})
    rows: list[dict[str, Any]] = r.json() if r.status_code == 200 else []
    if args.get("ciudad"):
        ciudad = ctx_city(args, ctx)
        rows = [x for x in rows if x.get("ciudad") in (None, ciudad)]
    rows = rows[:MAX_ITEMS]
    items = _numbered(ctx, rows, [{"tipo": x.get("tipo"), "titulo": x.get("titulo"),
                                   "detalle": short(x.get("detalle")), "ciudad": x.get("ciudad")} for x in rows],
                      [TABLA_A_TIPO.get(str(x.get("tabla"))) for x in rows])
    remember(ctx, "busqueda", items)
    if not items:
        return {"ok": True, "total": 0, "mensaje": f"No encontré nada con '{q}'."}
    return {"ok": True, "total": len(items), "resultados": items}


async def consultar_radicado(args: dict, ctx: dict) -> dict:
    radicado = text(args.get("radicado"), 30).upper().replace(" ", "")
    if not radicado:
        return {"ok": False, "mensaje": "Pídele el número de radicado."}
    r = await backend("GET", f"/danos/{radicado}")
    if r.status_code == 404:
        return {"ok": False, "mensaje": f"No existe un reporte de daños con radicado {radicado}."}
    if r.status_code != 200:
        return {"ok": False, "mensaje": "No pude consultar el radicado ahora."}
    d = r.json()
    return {"ok": True, "radicado": radicado, "estado": d.get("estado"), "direccion": d.get("direccion"),
            "nivel": d.get("nivel_percibido"), "fecha": d.get("fecha"), "observaciones": short(d.get("observaciones"))}


async def ver_alerta_temprana(args: dict, ctx: dict) -> dict:
    ciudad = ctx_city(args, ctx)
    resumen = []
    for z in await get_list("/co2/zonas", {"ciudad": ciudad}):
        lectura = z.get("ultima_lectura") or {}
        resumen.append({"zona": z.get("nombre"), "barrio": z.get("barrio"), "nivel": lectura.get("nivel"),
                        "alerta_activa": bool(lectura.get("alerta_activa")),
                        "asimetria_pct": lectura.get("asimetria_pct"), "origen": lectura.get("origen")})
    remember(ctx, "alerta_temprana", resumen)
    if not resumen:
        return {"ok": True, "total": 0, "mensaje": "No hay estaciones de alerta temprana en esta ciudad."}
    activas = [z for z in resumen if z["alerta_activa"]]
    return {"ok": True, "alertas_activas": len(activas), "zonas": resumen,
            "nota": "Red de alerta temprana ionosférica; origen 'simulado' indica datos de prueba."}


FUNCTIONS = {
    "buscar_ayuda": buscar_ayuda,
    "ver_necesidades": ver_necesidades,
    "ver_puntos_apoyo": ver_puntos_apoyo,
    "ver_eventos": ver_eventos,
    "ver_noticias": ver_noticias,
    "ver_viviendas": ver_viviendas,
    "ver_mascotas": ver_mascotas,
    "ver_estadisticas": ver_estadisticas,
    "buscar_en_plataforma": buscar_en_plataforma,
    "consultar_radicado": consultar_radicado,
    "ver_alerta_temprana": ver_alerta_temprana,
}

BUSCAR = prop("Palabras para filtrar (opcional).")

TOOLS = [
    fn("buscar_ayuda",
       "Busca QUIÉN PUEDE AYUDAR al usuario: ofrecimientos disponibles y centros de acopio.",
       {"que_necesitas": prop("Qué tipo de ayuda busca (alimentos, alojamiento, transporte…)."), "ciudad": CIUDAD_PROP},
       ["que_necesitas"]),
    fn("ver_necesidades", "Lista NECESIDADES pendientes (para quien quiere ayudar o donar).",
       {"buscar": BUSCAR, "ciudad": CIUDAD_PROP}),
    fn("ver_puntos_apoyo",
       "Lista PUNTOS DE APOYO: albergues, centros de acopio, farmacias, hospitales, veterinarias, fundaciones.",
       {"buscar": prop("Tipo o nombre (ej: 'albergue', 'farmacia') (opcional)."), "ciudad": CIUDAD_PROP}),
    fn("ver_eventos", "Lista EVENTOS activos (jornadas de entrega, brigadas…).", {"buscar": BUSCAR, "ciudad": CIUDAD_PROP}),
    fn("ver_noticias", "Lista las NOTICIAS y avisos publicados.", {"ciudad": CIUDAD_PROP}),
    fn("ver_viviendas", "Lista VIVIENDAS o alojamientos disponibles para damnificados.",
       {"tipo": prop("Filtrar por tipo (opcional).", ["gratis", "alquiler"]), "ciudad": CIUDAD_PROP}),
    fn("ver_mascotas", "Lista MASCOTAS perdidas o encontradas.",
       {"estado": prop("Filtrar (opcional).", ["perdido", "encontrado"]), "buscar": BUSCAR, "ciudad": CIUDAD_PROP}),
    fn("ver_estadisticas",
       "Da las cifras de IMPACTO: sectores afectados, necesidades atendidas/pendientes, ofrecimientos.",
       {"ciudad": CIUDAD_PROP}),
    fn("buscar_en_plataforma",
       "Busca en TODA la plataforma (necesidades, ofrecimientos, mascotas, puntos, eventos…) por palabra clave.",
       {"texto": prop("Qué buscar."), "ciudad": CIUDAD_PROP}, ["texto"]),
    fn("consultar_radicado", "Consulta el ESTADO de un reporte de daños con su número de radicado.",
       {"radicado": prop("Número de radicado.")}, ["radicado"]),
    fn("ver_alerta_temprana",
       "Consulta la ALERTA TEMPRANA sísmica (red ionosférica/CO2): nivel por zona y si hay alertas activas.",
       {"ciudad": CIUDAD_PROP}),
]
