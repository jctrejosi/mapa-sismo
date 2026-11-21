"""Respuestas con DATOS armadas por el sistema (no por el modelo).

Cuando Sísmico consulta algo (puntos de apoyo, mascotas, estadísticas…) el texto
se arma aquí con los resultados reales. Así el modelo no puede inventar ni
cambiar nombres, teléfonos o cifras, y además se ahorra la segunda llamada al
modelo (la que solo redactaba el resultado).
"""
from __future__ import annotations

from typing import Any, Callable

from .tools.common import CITY_LABELS
from .tools.confirmacion import format_phone

MAX_VOZ = 3

# Consulta → sección de la web donde se ve completa (se abre sola en modo voz).
SECCION_DE = {
    "ver_eventos": "eventos",
    "ver_mascotas": "mascotas",
    "ver_puntos_apoyo": "puntos",
    "ver_estadisticas": "dashboard",
    "ver_necesidades": "reportes",
    "ver_viviendas": "ofrecimientos",
}

_TITULOS = {
    "ver_necesidades": "Necesidades pendientes",
    "ver_puntos_apoyo": "Puntos de apoyo",
    "ver_eventos": "Eventos activos",
    "ver_noticias": "Últimas noticias",
    "ver_viviendas": "Viviendas disponibles",
    "ver_mascotas": "Mascotas reportadas",
    "buscar_en_plataforma": "Esto encontré",
}

# Consultas cuyas opciones admiten "quiero ayudar con la N".
_VOLUNTARIADO = {"ver_necesidades", "ver_mascotas", "buscar_en_plataforma"}


def _txt(value: Any) -> str:
    return " ".join(str(value or "").split())


def _partes(*valores: Any) -> str:
    return " — ".join(v for v in (_txt(x) for x in valores) if v)


def _tel(value: Any) -> str:
    numero = format_phone(value)
    return f"tel. {numero}" if numero else ""


def _necesidad(r: dict) -> str:
    urgente = "URGENTE" if str(r.get("prioridad") or "").lower() == "alta" else ""
    return _partes(r.get("tipo"), urgente, r.get("descripcion"), _tel(r.get("telefono")))


def _punto(r: dict) -> str:
    return _partes(r.get("nombre"), r.get("tipo"), r.get("direccion"), _tel(r.get("telefono")))


def _evento(r: dict) -> str:
    cuando = _txt(r.get("inicio"))[:16].replace("T", " ")
    return _partes(r.get("titulo"), r.get("direccion"), f"desde {cuando}" if cuando else "")


def _noticia(r: dict) -> str:
    return _partes(r.get("titulo"), r.get("resumen"))


def _vivienda(r: dict) -> str:
    precio = "gratis" if r.get("tipo") == "gratis" else (f"${r.get('precio')}" if r.get("precio") else r.get("tipo"))
    capacidad = f"para {r.get('capacidad')} personas" if r.get("capacidad") else ""
    return _partes(precio, capacidad, r.get("sector"), r.get("contacto"), _tel(r.get("telefono")))


def _mascota(r: dict) -> str:
    return _partes(r.get("animal"), r.get("nombre"), r.get("estado"), r.get("senas"), r.get("lugar"))


def _busqueda(r: dict) -> str:
    return _partes(r.get("tipo"), r.get("titulo"), r.get("detalle"))


_FILA: dict[str, Callable[[dict], str]] = {
    "ver_necesidades": _necesidad,
    "ver_puntos_apoyo": _punto,
    "ver_eventos": _evento,
    "ver_noticias": _noticia,
    "ver_viviendas": _vivienda,
    "ver_mascotas": _mascota,
    "buscar_en_plataforma": _busqueda,
}


def _lista(nombre: str, resultado: dict, voz: bool) -> str:
    filas = resultado.get("resultados") or []
    visibles = filas[:MAX_VOZ] if voz else filas
    lineas = [f"{_TITULOS[nombre]}:"]
    lineas += [f"{r.get('opcion', i)}. {_FILA[nombre](r)}" for i, r in enumerate(visibles, start=1)]
    if len(filas) > len(visibles):
        lineas.append(f"Hay {len(filas) - len(visibles)} más en la sección.")
    if nombre in _VOLUNTARIADO:
        lineas.append("Si quieres ayudar con alguna, dime su número.")
    return "\n".join(lineas)


def _ayuda(resultado: dict, voz: bool) -> str:
    ofrecimientos = resultado.get("ofrecimientos") or []
    centros = resultado.get("centros_acopio") or []
    limite = MAX_VOZ if voz else 5
    lineas: list[str] = []
    if ofrecimientos:
        lineas.append("Personas que ofrecen esa ayuda:")
        lineas += [f"{o.get('opcion')}. " + _partes(o.get("tipo"), o.get("descripcion"), o.get("nombre"),
                                                   _tel(o.get("telefono"))) for o in ofrecimientos[:limite]]
    if centros:
        lineas.append("Centros de acopio:")
        lineas += ["- " + _partes(c.get("nombre"), c.get("direccion"), _tel(c.get("telefono")))
                   for c in centros[:limite]]
    if not ofrecimientos:
        lineas.append("Si quieres, registro tu necesidad para que los voluntarios la vean.")
    return "\n".join(lineas)


def _estadisticas(r: dict) -> str:
    ciudad = r.get("ciudad") or ""
    ciudad = CITY_LABELS.get(str(ciudad), str(ciudad))
    return (f"Impacto en {ciudad}: {r.get('sectores_activos', 0)} de {r.get('total_sectores', 0)} sectores "
            f"afectados activos. Necesidades: {r.get('total_necesidades', 0)} en total, "
            f"{r.get('atendidas', 0)} atendidas, {r.get('en_proceso', 0)} en proceso y "
            f"{r.get('sin_asignar', 0)} sin asignar. Ofrecimientos disponibles: "
            f"{r.get('ofrecimientos_disponibles', 0)} de {r.get('total_ofrecimientos', 0)}.")


def _radicado(r: dict) -> str:
    return _partes(f"El radicado {r.get('radicado')} está en estado «{_txt(r.get('estado')) or 'sin estado'}»",
                   r.get("direccion"), r.get("observaciones")) + "."


def _alerta(r: dict, voz: bool) -> str:
    zonas = r.get("zonas") or []
    activas = [z for z in zonas if z.get("alerta_activa")]
    if not activas:
        return f"No hay alertas tempranas activas en las {len(zonas)} zonas monitoreadas."
    limite = MAX_VOZ if voz else 5
    detalle = "; ".join(_partes(z.get("zona"), z.get("barrio"), f"nivel {z.get('nivel')}") for z in activas[:limite])
    simulado = any(z.get("origen") == "simulado" for z in activas)
    return (f"Hay {len(activas)} alertas activas: {detalle}."
            + (" Ojo: son datos de prueba (simulados)." if simulado else ""))


def abrir_seccion(ctx: dict, nombre: str) -> None:
    """Tras una consulta, abre su sección en pantalla (si no se pidió ya otra acción).

    `auto` le indica al widget que no minimice el chat en el celular salvo en modo voz:
    la persona debe poder leer la respuesta.
    """
    pagina = SECCION_DE.get(nombre)
    payload = ctx.setdefault("payload", {})
    if pagina and "accion" not in payload:
        payload["accion"] = {"tipo": "navegar", "pagina": pagina, "auto": True}


def respuesta_consulta(nombre: str, resultado: dict, voz: bool = False) -> str | None:
    """Texto final de una consulta con sus datos reales, o None si no hay plantilla."""
    if not resultado.get("ok"):
        return None
    if resultado.get("total") == 0 and resultado.get("mensaje"):
        return str(resultado["mensaje"])
    if nombre in _FILA:
        return _lista(nombre, resultado, voz)
    if nombre == "buscar_ayuda":
        return _ayuda(resultado, voz)
    if nombre == "ver_estadisticas":
        return _estadisticas(resultado)
    if nombre == "consultar_radicado":
        return _radicado(resultado)
    if nombre == "ver_alerta_temprana":
        return _alerta(resultado, voz)
    return None
