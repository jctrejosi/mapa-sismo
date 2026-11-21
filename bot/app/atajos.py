"""Atajos SIN modelo: lo que se puede resolver con reglas no gasta tokens.

- Saludos, agradecimientos y "¿qué puedes hacer?"
- Listados ("¿qué albergues hay?", "muéstrame los eventos"): se consulta la
  plataforma y se responde con plantilla (los datos son siempre los reales)
- Cambio de ciudad ("cambia a Pereira") y navegación ("llévame a mascotas")
- Preguntas frecuentes de seguridad con respuestas fijas y verificadas

Solo se aplican a frases CORTAS y sin intención de registrar algo, para no
confundir "perdí mi perro" con "muéstrame las mascotas". Todo lo demás va al
modelo. Estos atajos siguen funcionando aunque el modelo esté saturado.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Awaitable, Callable, Optional

from . import plantillas
from .router import normalizar
from .tools import consultas, navegacion
from .tools.common import CITY_LABELS

MAX_PALABRAS = 14


@dataclass(frozen=True)
class Atajo:
    reply: str
    payload: dict = field(default_factory=dict)


SALUDO = ("¡Hola! Soy Sísmico, tu asistente solidario. Puedo reportar una necesidad, buscar quién te ayude, "
          "registrar mascotas, daños, viviendas o puntos de apoyo, y mostrarte eventos o noticias. ¿Qué necesitas?")
CAPACIDADES = ("Puedo: reportar una necesidad o una emergencia; buscar quién te ayude; registrar un ofrecimiento, "
               "una mascota perdida, daños en tu vivienda (Manizales), una vivienda o un punto de apoyo; "
               "mostrarte puntos de apoyo, eventos, noticias, estadísticas y la alerta temprana; "
               "y llevarte a cualquier sección. ¿Por dónde empezamos?")
GRACIAS = "¡Con gusto! Aquí estoy si necesitas algo más."

# Respuestas fijas y conservadoras (pautas generales de protección ante sismos en Colombia).
FAQ: tuple[tuple[re.Pattern[str], str], ...] = tuple((re.compile(p), r) for p, r in (
    (r"\b(numeros?|lineas?|telefonos?) de emergencia\b|\ba (quien|donde) (llamo|llamar)\b",
     "Líneas de emergencia en Colombia: 123 (línea única de emergencias), 119 (bomberos), "
     "132 (Cruz Roja) y 144 (Defensa Civil). Esta plataforma no es un canal de emergencia: "
     "si hay personas atrapadas o heridas, llama primero al 123."),
    (r"\bque (hago|debo hacer|hacer|hacemos)\b.*\b(durante|si|cuando)\b.*\b(sismo|temblor|terremoto|replica)\b|"
     r"\b(durante|en) (un|el) (sismo|temblor|terremoto)\b",
     "Durante un sismo: agáchate, cúbrete bajo una mesa firme o junto a un muro estructural y sujétate. "
     "Aléjate de ventanas y objetos que puedan caer, no uses ascensores y no salgas corriendo mientras tiembla. "
     "Cuando pare, sal con calma por la ruta de evacuación y ve a un lugar abierto."),
    (r"\b(despues|luego) (de|del) (un |el )?(sismo|temblor|terremoto)\b|\bolor a gas\b",
     "Después del sismo: revisa si hay heridos y llama al 123 si hace falta. Si hueles gas, no enciendas "
     "fósforos ni interruptores, cierra la llave del gas y sal del lugar. No entres a construcciones con "
     "grietas grandes y prepárate para réplicas. Si hay daños en tu casa, puedo ayudarte a reportarlos."),
    (r"\b(kit|maleta|morral|mochila) de emergencia\b",
     "Un kit de emergencia básico: agua potable, alimentos no perecederos, linterna y pilas, botiquín, "
     "medicamentos personales, copias de documentos, silbato, radio, cargador portátil, algo de dinero en "
     "efectivo y ropa abrigada. Revísalo cada seis meses."),
))

_SALUDO = re.compile(r"^(hola|ola|buenas|buenos dias|buenas tardes|buenas noches|hey|que tal|saludos)( sismico)?$")
_GRACIAS = re.compile(r"^(muchas )?gracias( sismico)?( por todo| por la ayuda)?$|^(ok|listo|vale|perfecto) gracias$")
_CAPACIDADES = re.compile(r"^(ayuda|menu|opciones)$|\bque (puedes|sabes) hacer\b|\ben que (me )?(puedes )?ayudar\w*\b")

# Pedidos de registro o emergencias: nunca se resuelven con atajos (el modelo extrae los datos).
_REGISTRO = re.compile(
    r"\b(perdi\w*|se (me )?(perdio|escapo)|encontre|necesit\w*|reportar|registrar|ofrec\w*|donar|crear|tengo|"
    r"quiero (reportar|registrar|ofrecer|donar|crear|ayudar|publicar)|atrapad\w*|herid\w*|derrumb\w*|"
    r"incendi\w*|mi (perro|gato|casa|perrito|gatito))\b")
_NAVEGAR = re.compile(r"^(por favor )?(llevame|lleva me|abre|abrir|abreme|ir|ve|vamos|vete|pasa(me)?) ")
_CONSULTA = re.compile(r"^(que|cuales|donde|hay|muestrame|mostrar|ver|lista|listame|dime|ensename|quiero ver|"
                       r"me (muestras|dices)|busca(me)?)\b|\bque hay\b|\bhay (algun|alguna|algunos|algunas)\b")
_CIUDAD = re.compile(r"\b(cambia|cambiar|cambiame|pasa|pasame|pon|ponme|muestrame|ver|ciudad)\b")

# Palabra → sección de la web (para navegación explícita).
_SECCIONES: tuple[tuple[re.Pattern[str], str], ...] = tuple((re.compile(p), s) for p, s in (
    (r"\bmapa\b", "mapa"),
    (r"\breportes?\b", "reportes"),
    (r"\bpuntos?( de apoyo)?\b", "puntos"),
    (r"\beventos?\b", "eventos"),
    (r"\bofrecimientos?\b", "ofrecimientos"),
    (r"\bmascotas?\b", "mascotas"),
    (r"\bdanos?\b", "danos"),
    (r"\b(impacto|estadisticas?|dashboard|cifras)\b", "dashboard"),
    (r"\b(como usar|ayuda|guia|instrucciones)\b", "ayuda"),
))

Consulta = Callable[[dict, dict], Awaitable[dict]]

_LISTADOS: tuple[tuple[re.Pattern[str], str, Consulta, dict], ...] = tuple(
    (re.compile(p), nombre, funcion, args) for p, nombre, funcion, args in (
        (r"\balertas?\b", "ver_alerta_temprana", consultas.ver_alerta_temprana, {}),
        (r"\b(estadisticas?|impacto|cifras)\b", "ver_estadisticas", consultas.ver_estadisticas, {}),
        (r"\b(noticias?|avisos?)\b", "ver_noticias", consultas.ver_noticias, {}),
        (r"\b(eventos?|jornadas?|brigadas?)\b", "ver_eventos", consultas.ver_eventos, {}),
        (r"\b(viviendas?|alojamientos?|arriendos?)\b", "ver_viviendas", consultas.ver_viviendas, {}),
        (r"\bnecesidades\b", "ver_necesidades", consultas.ver_necesidades, {}),
        (r"\b(albergues?|refugios?)\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {"buscar": "albergue"}),
        (r"\bfarmacias?\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {"buscar": "farmacia"}),
        (r"\bhospital(es)?\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {"buscar": "hospital"}),
        (r"\bveterinarias?\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {"buscar": "veterinaria"}),
        (r"\bacopio\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {"buscar": "acopio"}),
        (r"\bpuntos? de apoyo\b", "ver_puntos_apoyo", consultas.ver_puntos_apoyo, {}),
        (r"\b(mascotas?|perros?|gatos?)\b", "ver_mascotas", consultas.ver_mascotas, {}),
    )
)


def _consulta_para(texto: str) -> Optional[tuple[str, Consulta, dict]]:
    """Qué listado pide la persona (nombre, función, argumentos), o None."""
    for patron, nombre, funcion, base in _LISTADOS:
        if not patron.search(texto):
            continue
        args = dict(base)
        if nombre == "ver_viviendas" and "gratis" in texto:
            args["tipo"] = "gratis"
        if nombre == "ver_mascotas" and ("perdid" in texto or "encontrad" in texto):
            args["estado"] = "perdido" if "perdid" in texto else "encontrado"
        if (ciudad := _ciudad_en(texto)) and ciudad != "Colombia":
            args["ciudad"] = ciudad
        return nombre, funcion, args
    return None


def _ciudad_en(texto: str) -> Optional[str]:
    if re.search(r"\b(colombia|todas las ciudades)\b", texto):
        return "Colombia"
    for slug, label in CITY_LABELS.items():
        if re.search(rf"\b({normalizar(label)}|{slug.replace('_', ' ')})\b", texto):
            return label
    return None


def _seccion_en(texto: str) -> Optional[str]:
    return next((s for patron, s in _SECCIONES if patron.search(texto)), None)


async def _listado(texto: str, ctx: dict) -> Optional[Atajo]:
    encontrada = _consulta_para(texto)
    if not encontrada:
        return None
    nombre, funcion, args = encontrada
    resultado = await funcion(args, ctx)
    reply = plantillas.respuesta_consulta(nombre, resultado, voz=bool(ctx.get("modo_voz")))
    if reply is None:
        return None
    plantillas.abrir_seccion(ctx, nombre)
    return Atajo(reply, ctx.get("payload") or {})


async def _abrir(seccion: str, ctx: dict) -> Atajo:
    resultado = await navegacion.ir_a_seccion({"seccion": seccion}, ctx)
    return Atajo(str(resultado["mensaje"]), ctx.get("payload") or {})


async def resolver(mensaje: str, ctx: dict) -> Optional[Atajo]:
    """Respuesta inmediata sin modelo, o None si el mensaje necesita al modelo."""
    texto = normalizar(mensaje)
    if not texto or len(texto.split()) > MAX_PALABRAS:
        return None
    if _SALUDO.match(texto):
        return Atajo(SALUDO)
    if _GRACIAS.match(texto):
        return Atajo(GRACIAS)
    if _CAPACIDADES.search(texto):
        return Atajo(CAPACIDADES)
    # Antes que las preguntas frecuentes: "qué hago si estoy atrapado tras el sismo" es una emergencia.
    if _REGISTRO.search(texto):
        return None
    for patron, respuesta in FAQ:
        if patron.search(texto):
            return Atajo(respuesta)

    consulta = bool(_CONSULTA.search(texto))
    if consulta and (atajo := await _listado(texto, ctx)):
        return atajo
    if _CIUDAD.search(texto) and (ciudad := _ciudad_en(texto)):
        resultado = await navegacion.cambiar_ciudad({"ciudad": ciudad}, ctx)
        if resultado.get("ok"):
            return Atajo(str(resultado["mensaje"]), ctx.get("payload") or {})
    if (consulta or _NAVEGAR.match(texto)) and (seccion := _seccion_en(texto)):
        return await _abrir(seccion, ctx)
    return None
