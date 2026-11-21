"""Modo degradado: qué responde Sísmico cuando el modelo no responde (saturado o sin internet).

En vez de un error, una respuesta útil sin modelo: en emergencias, el 123; en
registros, abrir el formulario de la web para hacerlo directamente; y siempre,
recordar lo que sigue funcionando sin modelo (listados y navegación).
"""
from __future__ import annotations

from .router import Ruta

# Función de registro → sección de la web con su formulario.
_FORMULARIO = {
    "realizar_reporte": ("necesito_ayuda", "pedir ayuda"),
    "ofrecer_ayuda": ("ofrecimientos", "registrar tu ofrecimiento"),
    "ofrecer_vivienda": ("ofrecimientos", "ofrecer la vivienda"),
    "reportar_mascota": ("mascotas", "reportar la mascota"),
    "reportar_danos": ("danos", "reportar los daños"),
    "registrar_punto_apoyo": ("puntos", "registrar el punto de apoyo"),
    "crear_evento": ("eventos", "crear el evento"),
}
# Con más herramientas que esto el router no supo el tema: no se adivina un formulario.
_MAX_HERRAMIENTAS_TEMA = 8

OCUPADA = "Ahora mismo no puedo pensar una respuesta completa (no tengo conexión o hay mucha demanda)."
SIGUE_FUNCIONANDO = ("Mientras tanto puedes pedirme listas como «qué albergues hay» o «muéstrame los eventos», "
                     "o que te lleve a una sección.")


def respuesta(ruta: Ruta) -> dict:
    """Respuesta (y acción de pantalla) cuando ningún proveedor del modelo tiene cupo."""
    if ruta.emergencia:
        return {
            "reply": ("Si hay personas atrapadas, heridas o en riesgo, llama YA al 123 (bomberos 119). "
                      f"{OCUPADA} Te abro «Necesito ayuda» para que pidas rescate con tu ubicación; "
                      "se envía apenas haya señal."),
            "payload": {"accion": {"tipo": "navegar", "pagina": "necesito_ayuda"}, "degradado": True},
        }
    registro = next((h for h in ruta.herramientas if h in _FORMULARIO), None)
    if registro and len(ruta.herramientas) <= _MAX_HERRAMIENTAS_TEMA:
        pagina, que = _FORMULARIO[registro]
        return {
            "reply": f"{OCUPADA} Te abro el formulario para {que} directamente, o inténtalo de nuevo en unos segundos.",
            "payload": {"accion": {"tipo": "navegar", "pagina": pagina}, "degradado": True},
        }
    return {"reply": f"{OCUPADA} Inténtalo de nuevo en unos segundos. {SIGUE_FUNCIONANDO}",
            "payload": {"degradado": True}}
