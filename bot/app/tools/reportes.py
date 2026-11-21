"""Herramientas que REGISTRAN información en la plataforma (equivalen a los formularios web).

Cada una valida lo mínimo, pide al usuario lo que falte (vía `missing`) y llama al
POST público del backend con los mismos campos que envía la web.
"""
import time
from typing import Any, Awaitable, Callable

from .common import (
    CIUDAD_PROP,
    bad_phone,
    ctx_city,
    fn,
    get_list,
    listing_choice,
    locate,
    location_note,
    missing,
    phone,
    place_in_text,
    post,
    prop,
    remember,
    text,
)

# Mismas categorías que la web (interfaz web/src/data/mock.ts → TIPOS_NECESIDAD_GRUPOS),
# para que los reportes de Sísmico salgan con su ícono y capa en el mapa.
TIPOS_NECESIDAD = [
    "Comida y agua", "Servicios médicos", "Atención psicosocial", "Refugio y abrigo", "Escombros",
    "Maquinaria y rescate", "Transporte", "Voluntariado", "Mascotas", "Otro",
]
# Palabras → categoría (por si el modelo dice "Alimentos", "Medicamentos", "atrapados"…).
_TIPO_POR_PALABRA = [
    (("atrapad", "rescate", "escombros encima", "bajo escombros", "sepultad", "derrumb", "maquinaria"), "Maquinaria y rescate"),
    (("herid", "medic", "salud", "sangr", "hospital", "ambulancia", "inconsciente", "fractur"), "Servicios médicos"),
    (("psicol", "ansiedad", "crisis", "panico", "pánico", "emocional"), "Atención psicosocial"),
    (("comida", "aliment", "agua", "mercado", "hambre", "leche"), "Comida y agua"),
    (("refugio", "albergue", "techo", "carpa", "cobija", "ropa", "abrigo", "dormir"), "Refugio y abrigo"),
    (("escombro",), "Escombros"),
    (("transporte", "traslado", "llevar"), "Transporte"),
    (("voluntari",), "Voluntariado"),
    (("mascota", "perro", "gato", "veterin"), "Mascotas"),
]


def _tipo_necesidad(tipo: str, descripcion: str) -> str:
    """Categoría de la web: la que indicó el modelo si es válida; si no, por palabras clave."""
    if tipo in TIPOS_NECESIDAD:
        return tipo
    texto = f"{tipo} {descripcion}".lower()
    return next((cat for palabras, cat in _TIPO_POR_PALABRA if any(p in texto for p in palabras)), "Otro")
CATEGORIAS_OFRECIMIENTO = [
    "Comida y agua", "Servicios médicos", "Atención psicosocial", "Mascotas", "Transporte",
    "Voluntariado", "Refugio y abrigo", "Escombros", "Maquinaria y rescate", "Otros",
]
TIPOS_PUNTO_APOYO = [
    "Farmacia / Dispensario", "Banco de sangre", "Veterinaria", "Ancianato", "Albergue",
    "Fundación", "Centro de acopio", "Líder de barrio", "Hospital", "ONG", "Otro",
]
TABLAS_VOLUNTARIADO = {
    "necesidad": "necesidades",
    "ofrecimiento": "ofrecimientos",
    "mascota": "mascotas_perdidas",
    "vivienda": "viviendas",
    "danos": "reportes_danos",
    "evento": "eventos",
    "punto_apoyo": "puntos_apoyo",
}

NOMBRE = prop("Nombre de la persona que registra.")
TELEFONO = prop("Teléfono de contacto (10 dígitos, ej: 3103817213).")


def _base(args: dict, ctx: dict) -> dict[str, Any]:
    """Campos comunes: ciudad y visitante (para que aparezca en 'Mis reportes')."""
    return {"ciudad": ctx_city(args, ctx), "visitor_id": text(ctx.get("visitor_id"), 64) or None}


def _done(ctx: dict, kind: str, data: dict, code_key: str = "pin", **extra: Any) -> dict:
    code = data.get(code_key)
    remember(ctx, "registro", {"tipo": kind, code_key: code, **extra})
    return {"ok": True, "mensaje": f"{kind} guardado correctamente.", code_key: code, **extra}


def _contact(args: dict, *, required: bool = True) -> tuple[str, str, dict | None]:
    """(nombre, teléfono, error) con el teléfono normalizado y validado."""
    nombre = text(args.get("nombre"), 120)
    tel = phone(args.get("telefono"))
    if required and (falta := missing(nombre=nombre, telefono=tel)):
        return nombre, tel, falta
    return nombre, tel, bad_phone(tel) if tel else None


# ── 1. Necesidad ──────────────────────────────────────────────────────

async def _sector_for(ciudad: str, ubicacion: str, ctx: dict) -> tuple[bool, dict]:
    """Sector existente cuyo nombre/barrio coincida; si no, lo crea en la ubicación dicha."""
    if ubicacion:
        for s in await get_list("/sectores", {"ciudad": ciudad}):
            nombre = f"{s.get('nombre') or ''} {s.get('barrio') or ''}".lower()
            if ubicacion.lower() in nombre:
                return True, s
    lat, lng, _ = await locate(ubicacion, ciudad, ctx)
    return await post("/sectores", {
        "ciudad": ciudad,
        "nombre": ubicacion or "Reporte desde el chat",
        "barrio": ubicacion,
        "lat": lat,
        "lng": lng,
        "descripcion": "Reporte creado desde el chat (Sísmico)",
        "nivel_afectacion": "leve",
        "estado": "activo",
    })


async def realizar_reporte(args: dict, ctx: dict) -> dict:
    descripcion = text(args.get("descripcion"), 1000)
    tel = phone(args.get("telefono"))
    if (falta := missing(descripcion=descripcion, telefono=tel)) or (falta := bad_phone(tel)):
        return falta
    base = _base(args, ctx)
    ubicacion = text(args.get("ubicacion"), 120) or place_in_text(descripcion)
    ok, sector = await _sector_for(base["ciudad"], ubicacion, ctx)
    if not ok:
        return {"ok": False, **sector}
    tipo = text(args.get("tipo"), 40)
    prioridad = args.get("prioridad")
    ok, need = await post("/necesidades", {
        "sector_id": sector["id"],
        "tipo": _tipo_necesidad(tipo, descripcion),
        "descripcion": descripcion,
        "cantidad": text(args.get("cantidad"), 60),
        "prioridad": prioridad if prioridad in ("alta", "media", "baja") else "alta",
        "estado": "requiere",
        "reportado_por": text(args.get("nombre"), 120) or "Reporte vía Sísmico",
        "telefono_reporta": tel,
        "visitor_id": base["visitor_id"],
    })
    if not ok:
        return {"ok": False, **need}
    return _done(ctx, "Reporte de necesidad", need, sector=sector.get("nombre"))


# ── 2. Ofrecer ayuda ──────────────────────────────────────────────────

async def ofrecer_ayuda(args: dict, ctx: dict) -> dict:
    nombre, tel, falta = _contact(args)
    tipo = text(args.get("tipo"), 60)
    if falta or (falta := missing(tipo=tipo)):
        return falta
    base = _base(args, ctx)
    lat, lng, precision = await locate(
        text(args.get("direccion"), 160), base["ciudad"], ctx, hint_text=text(args.get("descripcion"), 300)
    )
    ok, data = await post("/ofrecimientos", {
        **base,
        "nombre_ofrece": nombre,
        "telefono_ofrece": tel,
        "tipo": tipo if tipo in CATEGORIAS_OFRECIMIENTO else "Otros",
        "descripcion": text(args.get("descripcion"), 1000),
        "cantidad": text(args.get("cantidad"), 60),
        "lat": lat,
        "lng": lng,
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Ofrecimiento de ayuda", data, ubicacion=location_note(precision))


# ── 3. Mascotas ───────────────────────────────────────────────────────

async def reportar_mascota(args: dict, ctx: dict) -> dict:
    nombre, tel, falta = _contact(args)
    animal = text(args.get("tipo_animal"), 40)
    lugar = text(args.get("lugar_visto"), 160)
    if falta or (falta := missing(tipo_animal=animal, lugar_visto=lugar)):
        return falta
    base = _base(args, ctx)
    lat, lng, precision = await locate(lugar, base["ciudad"], ctx)
    ok, data = await post("/mascotas", {
        **base,
        "tipo_animal": animal,
        "nombre_mascota": text(args.get("nombre_mascota"), 80),
        "senas": text(args.get("senas"), 600),
        "lugar_visto": lugar,
        "estado": "encontrado" if args.get("estado") == "encontrado" else "perdido",
        "nombre_reporta": nombre,
        "telefono_reporta": tel,
        "lat": lat,
        "lng": lng,
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Reporte de mascota", data, ubicacion=location_note(precision))


# ── 4. Daños en inmuebles ─────────────────────────────────────────────

async def reportar_danos(args: dict, ctx: dict) -> dict:
    base = _base(args, ctx)
    if base["ciudad"] != "manizales":
        return {"ok": False, "mensaje": "El reporte de daños en viviendas solo está habilitado para Manizales."}
    nombre, tel, falta = _contact(args)
    inmueble = text(args.get("tipo_inmueble"), 60)
    direccion = text(args.get("direccion"), 160)
    if falta or (falta := missing(tipo_inmueble=inmueble, direccion=direccion)):
        return falta
    barrio = text(args.get("barrio"), 80)
    direccion_completa = f"{direccion}, {barrio}" if barrio and barrio.lower() not in direccion.lower() else direccion
    lat, lng, precision = await locate(direccion_completa, base["ciudad"], ctx)
    nivel = args.get("nivel_percibido")
    habitado = args.get("habitado")
    ok, data = await post("/danos", {
        **base,
        "tipo_inmueble": inmueble,
        "direccion": direccion_completa,
        "habitado": habitado if habitado in ("si", "no", "evacuado") else "si",
        "nivel_percibido": nivel if nivel in ("leve", "moderado", "severo", "colapso") else "moderado",
        "descripcion": text(args.get("descripcion"), 1000),
        "nombre_reportante": nombre,
        "telefono_reportante": tel,
        "cedula": text(args.get("cedula"), 20),
        "lat": lat,
        "lng": lng,
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Reporte de daños", data, code_key="radicado", ubicacion=location_note(precision))


# ── 5. Vivienda ───────────────────────────────────────────────────────

async def ofrecer_vivienda(args: dict, ctx: dict) -> dict:
    nombre, tel, falta = _contact(args)
    if falta:
        return falta
    ok, data = await post("/viviendas", {
        **_base(args, ctx),
        "nombre_ofrece": nombre,
        "telefono_ofrece": tel,
        "tipo": "alquiler" if args.get("tipo") == "alquiler" else "gratis",
        "precio": text(args.get("precio"), 60),
        "capacidad": text(args.get("capacidad"), 60),
        "tiempo_disponible": text(args.get("tiempo_disponible"), 60),
        "sector_referencia": text(args.get("sector"), 120),
        "descripcion": text(args.get("descripcion"), 1000),
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Oferta de vivienda", data)


# ── 6. Punto de apoyo ─────────────────────────────────────────────────

async def registrar_punto_apoyo(args: dict, ctx: dict) -> dict:
    nombre = text(args.get("nombre"), 120)
    direccion = text(args.get("direccion"), 160)
    if falta := missing(nombre=nombre, direccion=direccion):
        return falta
    _, tel, falta = _contact(args, required=False)
    if falta:
        return falta
    base = _base(args, ctx)
    lat, lng, precision = await locate(direccion, base["ciudad"], ctx)
    tipo = text(args.get("tipo"), 60)
    ok, data = await post("/puntos-apoyo", {
        **base,
        "nombre": nombre,
        "direccion": direccion,
        "tipo": tipo if tipo in TIPOS_PUNTO_APOYO else "Otro",
        "telefono": tel or None,
        "lat": lat,
        "lng": lng,
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Punto de apoyo", data, ubicacion=location_note(precision))


# ── 7. Evento (requiere el PIN de un punto de apoyo) ──────────────────

async def crear_evento(args: dict, ctx: dict) -> dict:
    pin = text(args.get("pin_punto_apoyo"), 10)
    titulo = text(args.get("titulo"), 160)
    if falta := missing(pin_punto_apoyo=pin, titulo=titulo):
        return falta
    base = _base(args, ctx)
    direccion = text(args.get("direccion"), 160)
    lat, lng, precision = await locate(direccion, base["ciudad"], ctx)
    ok, data = await post("/eventos", {
        **base,
        "punto_pin": pin,
        "titulo": titulo,
        "descripcion": text(args.get("descripcion"), 1000),
        "direccion": direccion,
        "fecha_inicio": text(args.get("fecha_inicio"), 40) or None,
        "fecha_fin": text(args.get("fecha_fin"), 40) or None,
        "lat": lat,
        "lng": lng,
    })
    if not ok:
        return {"ok": False, **data}
    return _done(ctx, "Evento", data, ubicacion=location_note(precision))


# ── 8. Voluntariado: ofrecerse a ayudar en un registro concreto ───────

async def ofrecerse_voluntario(args: dict, ctx: dict) -> dict:
    nombre, tel, falta = _contact(args)
    if falta:
        return falta
    # La opción elegida ("la primera" = 1) se resuelve con la última lista que vio el usuario;
    # nunca se confía en un id escrito por el modelo.
    elegido = listing_choice(ctx, args.get("opcion"))
    if not elegido:
        return {"ok": False, "mensaje": (
            "No sé a cuál registro se refiere: primero muestra una lista (ver_necesidades, ver_mascotas, "
            "buscar_en_plataforma…) y pregúntale qué número de opción elige.")}
    tipo, registro_id = elegido
    tabla = TABLAS_VOLUNTARIADO[tipo]
    ok, data = await post("/voluntarios", {
        "tabla": tabla,
        "registro_id": registro_id,
        "tipo": "persona",
        "nombre": nombre,
        "telefono": tel,
        "mensaje": text(args.get("mensaje"), 500),
        "visitor_id": text(ctx.get("visitor_id"), 64) or None,
    })
    if not ok:
        return {"ok": False, **data}
    remember(ctx, "registro", {"tipo": "Voluntariado", "tabla": tabla, "registro_id": registro_id})
    return {"ok": True, "mensaje": "Quedó inscrito como voluntario; quien hizo el reporte podrá contactarlo."}


# ── Protección contra registros duplicados ────────────────────────────
# Con voz es fácil que una confirmación ("sí, guárdalo") llegue dos veces o que el
# modelo repita la acción: si en la misma sesión se repite el MISMO registro (mismos
# campos de identidad) se devuelve el resultado anterior en vez de crear otro PIN.
IDENTITY_FIELDS: dict[str, tuple[str, ...]] = {
    "realizar_reporte": ("telefono", "descripcion"),
    "ofrecer_ayuda": ("telefono", "tipo"),
    "reportar_mascota": ("telefono", "tipo_animal", "nombre_mascota"),
    "reportar_danos": ("telefono", "direccion"),
    "ofrecer_vivienda": ("telefono", "tipo"),
    "registrar_punto_apoyo": ("nombre", "direccion"),
    "crear_evento": ("pin_punto_apoyo", "titulo"),
    "ofrecerse_voluntario": ("telefono", "opcion"),
}
_DONE_TTL_S = 15 * 60
_DONE: dict[str, tuple[float, dict]] = {}


def _identity(name: str, args: dict, ctx: dict) -> str:
    parts = []
    for field in IDENTITY_FIELDS[name]:
        value = args.get(field)
        if field == "opcion":  # el registro real elegido, no la posición en una lista cualquiera
            value = listing_choice(ctx, value)
        parts.append(phone(value) if field == "telefono" else text(value, 60).lower())
    return f"{ctx.get('session_id')}|{name}|{'|'.join(parts)}"


def _once_per_session(name: str, func: Callable[[dict, dict], Awaitable[dict]]) -> Callable[[dict, dict], Awaitable[dict]]:
    async def wrapper(args: dict, ctx: dict) -> dict:
        key = _identity(name, args, ctx)
        now = time.monotonic()
        previous = _DONE.get(key)
        if previous and now - previous[0] < _DONE_TTL_S:
            return {**previous[1], "mensaje": "Ya estaba registrado (no se duplicó). " + previous[1].get("mensaje", "")}
        result = await func(args, ctx)
        if result.get("ok"):
            if len(_DONE) > 2000:
                _DONE.clear()
            _DONE[key] = (now, result)
        return result

    return wrapper


_RAW_FUNCTIONS = {
    "realizar_reporte": realizar_reporte,
    "ofrecer_ayuda": ofrecer_ayuda,
    "reportar_mascota": reportar_mascota,
    "reportar_danos": reportar_danos,
    "ofrecer_vivienda": ofrecer_vivienda,
    "registrar_punto_apoyo": registrar_punto_apoyo,
    "crear_evento": crear_evento,
    "ofrecerse_voluntario": ofrecerse_voluntario,
}
# Ejecutores REALES (hacen el POST). El modelo no los llama directamente: pasan por
# confirmacion.py, que primero muestra el resumen y solo guarda cuando la persona dice «sí».
EXECUTORS = {name: _once_per_session(name, func) for name, func in _RAW_FUNCTIONS.items()}

TOOLS = [
    fn("realizar_reporte",
       "Registra una NECESIDAD (comida, agua, medicamentos, refugio, escombros…) o una EMERGENCIA "
       "(personas atrapadas, heridas, derrumbes: tipo 'Maquinaria y rescate' o 'Servicios médicos' y "
       "prioridad 'alta'). Requiere descripción, teléfono y barrio; pide lo que falte. Devuelve un PIN.",
       {"descripcion": prop("Qué pasa o qué necesita (ej: '5 personas atrapadas bajo escombros')."),
        "telefono": TELEFONO,
        "ubicacion": prop("Barrio, sector o dirección aproximada (OBLIGATORIO: así aparece en el mapa)."),
        "tipo": prop("Categoría de la necesidad.", TIPOS_NECESIDAD),
        "prioridad": prop("Urgencia: 'alta' si hay riesgo para la vida o personas atrapadas/heridas.",
                          ["alta", "media", "baja"]),
        "cantidad": prop("Cantidad o número de personas (opcional)."),
        "nombre": prop("Nombre de quien reporta (opcional)."),
        "ciudad": CIUDAD_PROP},
       ["descripcion", "telefono", "ubicacion"]),
    fn("ofrecer_ayuda",
       "Registra un OFRECIMIENTO: el usuario quiere dar ayuda (comida, transporte, atención médica, "
       "voluntariado…). Requiere nombre, teléfono y tipo. Devuelve un PIN.",
       {"nombre": NOMBRE, "telefono": TELEFONO,
        "tipo": prop("Tipo de ayuda que ofrece.", CATEGORIAS_OFRECIMIENTO),
        "descripcion": prop("Detalle de lo que ofrece (opcional)."),
        "cantidad": prop("Cantidad disponible (opcional)."),
        "direccion": prop("Barrio o dirección donde está o entrega la ayuda (pásalo siempre que lo mencione)."),
        "ciudad": CIUDAD_PROP},
       ["nombre", "telefono", "tipo"]),
    fn("reportar_mascota",
       "Reporta una MASCOTA PERDIDA o ENCONTRADA. Requiere tipo de animal, lugar donde se vio, nombre "
       "y teléfono de quien reporta. Devuelve un PIN.",
       {"tipo_animal": prop("Perro, gato, etc."),
        "estado": prop("Si la perdió o la encontró.", ["perdido", "encontrado"]),
        "nombre_mascota": prop("Nombre de la mascota (opcional)."),
        "senas": prop("Señas particulares: color, tamaño, collar… (opcional)."),
        "lugar_visto": prop("Dirección o barrio donde se vio por última vez."),
        "nombre": NOMBRE, "telefono": TELEFONO, "ciudad": CIUDAD_PROP},
       ["tipo_animal", "lugar_visto", "nombre", "telefono"]),
    fn("reportar_danos",
       "Reporta DAÑOS en una vivienda o edificación por el sismo (solo Manizales). Requiere tipo de "
       "inmueble, dirección, nombre y teléfono. Devuelve un número de RADICADO.",
       {"tipo_inmueble": prop("Casa, apartamento, local, edificio…"),
        "direccion": prop("Dirección del inmueble."),
        "barrio": prop("Barrio (opcional)."),
        "nivel_percibido": prop("Gravedad del daño.", ["leve", "moderado", "severo", "colapso"]),
        "habitado": prop("Si sigue habitado.", ["si", "no", "evacuado"]),
        "descripcion": prop("Qué daños tiene (grietas, techo, muros…)."),
        "nombre": NOMBRE, "telefono": TELEFONO,
        "cedula": prop("Cédula del reportante (opcional)."),
        "ciudad": CIUDAD_PROP},
       ["tipo_inmueble", "direccion", "nombre", "telefono"]),
    fn("ofrecer_vivienda",
       "Publica una OFERTA DE VIVIENDA o alojamiento temporal (gratis o en alquiler) para damnificados. "
       "Requiere nombre y teléfono. Devuelve un PIN.",
       {"nombre": NOMBRE, "telefono": TELEFONO,
        "tipo": prop("Gratis o en alquiler.", ["gratis", "alquiler"]),
        "precio": prop("Precio si es alquiler (opcional)."),
        "capacidad": prop("Cuántas personas caben (opcional)."),
        "tiempo_disponible": prop("Por cuánto tiempo (opcional)."),
        "sector": prop("Barrio o sector de referencia (opcional)."),
        "descripcion": prop("Detalles (opcional)."),
        "ciudad": CIUDAD_PROP},
       ["nombre", "telefono"]),
    fn("registrar_punto_apoyo",
       "Registra un PUNTO DE APOYO (albergue, centro de acopio, farmacia, hospital, fundación, líder de "
       "barrio…). Requiere nombre y dirección. Devuelve un PIN que sirve para crear eventos.",
       {"nombre": prop("Nombre del punto."), "direccion": prop("Dirección."),
        "tipo": prop("Tipo de punto.", TIPOS_PUNTO_APOYO),
        "telefono": prop("Teléfono del punto (opcional)."),
        "ciudad": CIUDAD_PROP},
       ["nombre", "direccion"]),
    fn("crear_evento",
       "Crea un EVENTO (jornada de entrega, brigada, vacunación…) asociado a un punto de apoyo. "
       "Requiere el PIN de 4 dígitos del punto de apoyo y un título.",
       {"pin_punto_apoyo": prop("PIN del punto de apoyo que organiza."),
        "titulo": prop("Título del evento."),
        "descripcion": prop("Detalle (opcional)."),
        "direccion": prop("Dónde será (opcional)."),
        "fecha_inicio": prop("Inicio en ISO 8601, ej 2026-11-21T09:00 (opcional)."),
        "fecha_fin": prop("Fin en ISO 8601 (opcional)."),
        "ciudad": CIUDAD_PROP},
       ["pin_punto_apoyo", "titulo"]),
    fn("ofrecerse_voluntario",
       "Inscribe al usuario como VOLUNTARIO para ayudar en un registro de la ÚLTIMA LISTA que le mostraste "
       "(necesidades, mascotas, eventos, búsqueda…). Indica el número de opción que eligió (1 = la primera). "
       "Requiere nombre y teléfono.",
       {"opcion": prop("Número de la opción elegida en la última lista mostrada (1, 2, 3…).", kind="integer"),
        "nombre": NOMBRE, "telefono": TELEFONO,
        "mensaje": prop("Mensaje para quien reportó (opcional).")},
       ["opcion", "nombre", "telefono"]),
]
