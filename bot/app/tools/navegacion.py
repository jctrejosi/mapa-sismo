"""Herramientas de NAVEGACIÓN: Sísmico mueve la interfaz (sección y ciudad).

No llaman al backend: dejan una acción en el payload de la respuesta y el
widget del chat la ejecuta en el navegador (ver ChatbotWidget.tsx).
"""
from .common import CITY_LABELS, city_slug, fn, prop, remember

# id de página en la web → descripción que entiende el modelo
SECCIONES = {
    "mapa": "Mapa de sectores afectados",
    "reportes": "Reportes (listado de necesidades sobre el mapa)",
    "puntos": "Puntos de apoyo",
    "eventos": "Eventos",
    "ofrecimientos": "Ofrecimientos de ayuda",
    "mascotas": "Mascotas perdidas y encontradas",
    "danos": "Reporte de daños en viviendas",
    "dashboard": "Impacto / estadísticas",
    "ayuda": "Cómo usar la plataforma",
}


async def ir_a_seccion(args: dict, ctx: dict) -> dict:
    seccion = str(args.get("seccion") or "").strip().lower()
    if seccion not in SECCIONES:
        return {"ok": False, "mensaje": "Esa sección no existe. Opciones: " + ", ".join(SECCIONES.values())}
    remember(ctx, "accion", {"tipo": "navegar", "pagina": seccion})
    return {"ok": True, "mensaje": f"Abriendo la sección {SECCIONES[seccion]}."}


async def cambiar_ciudad(args: dict, ctx: dict) -> dict:
    raw = str(args.get("ciudad") or "").strip()
    if raw.lower() == "colombia":
        remember(ctx, "accion", {"tipo": "ciudad", "ciudad": "Colombia"})
        return {"ok": True, "mensaje": "Mostrando todas las ciudades (Colombia)."}
    slug = city_slug(raw, default="")
    if not slug:
        return {"ok": False, "mensaje": "Esa ciudad no está en la plataforma. Opciones: " + ", ".join(CITY_LABELS.values())}
    label = CITY_LABELS[slug]
    ctx["ciudad"] = slug  # las siguientes herramientas de este turno usan la nueva ciudad
    remember(ctx, "accion", {"tipo": "ciudad", "ciudad": label})
    return {"ok": True, "mensaje": f"Ciudad cambiada a {label}."}


FUNCTIONS = {"ir_a_seccion": ir_a_seccion, "cambiar_ciudad": cambiar_ciudad}

TOOLS = [
    fn("ir_a_seccion",
       "ABRE una sección de la plataforma en pantalla (ej: 'llévame a mascotas', 'muéstrame el mapa', "
       "'abre los eventos', 'quiero ver el impacto').",
       {"seccion": prop("Sección a abrir: " + "; ".join(f"{k} = {v}" for k, v in SECCIONES.items()),
                        list(SECCIONES))},
       ["seccion"]),
    fn("cambiar_ciudad",
       "CAMBIA la ciudad que se muestra en la plataforma (ej: 'cambia a Pereira', 'muéstrame Cali'). "
       "'Colombia' muestra todas.",
       {"ciudad": prop("Ciudad.", [*CITY_LABELS.values(), "Colombia"])},
       ["ciudad"]),
]
