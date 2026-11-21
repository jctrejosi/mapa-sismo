"""Router de intención: decide qué herramientas ve el modelo en cada mensaje.

Mandar las 21 herramientas en cada petición cuesta ~4 800 tokens (casi todo el
límite por minuto de Groq) y además confunde al modelo. Aquí se clasifica el
mensaje con palabras clave (sin gastar tokens) y solo se envían las 2-6
herramientas relevantes.

- Si el mensaje no tiene palabras clave (p. ej. "barrio Chipre" mientras se
  llena un reporte) se reutilizan las herramientas del turno anterior.
- Si tampoco hay turno anterior, se envía un conjunto GENERAL (lo más pedido).

La intención también fija la PRIORIDAD en la cola del modelo: las emergencias
pasan primero.
"""
from __future__ import annotations

import re
import time
import unicodedata
from dataclasses import dataclass

from . import tools

PRIORIDAD_EMERGENCIA = 0
PRIORIDAD_REGISTRO = 1
PRIORIDAD_CONSULTA = 2

REGISTROS = frozenset({
    "realizar_reporte", "ofrecer_ayuda", "reportar_mascota", "reportar_danos",
    "ofrecer_vivienda", "registrar_punto_apoyo", "crear_evento", "ofrecerse_voluntario",
})

# (intención, patrón sobre el texto normalizado sin tildes, herramientas)
_INTENCIONES: tuple[tuple[str, re.Pattern[str], tuple[str, ...]], ...] = tuple(
    (nombre, re.compile(patron), herramientas)
    for nombre, patron, herramientas in (
        ("emergencia",
         r"\b(atrapad\w*|herid\w*|derrumb\w*|incendi\w*|colaps\w*|sangr\w*|inconscient\w*|no respira|"
         r"se (cayo|vino abajo)|escombro\w*|auxilio|socorro|emergencia|rescate|sepultad\w*|fuga de gas)\b",
         ("realizar_reporte",)),
        ("danos",
         r"\b(danos?|grieta\w*|fisura\w*|agrietad\w*|radicado|se (me )?(rajo|agriet\w*)|estructura)\b",
         ("reportar_danos", "consultar_radicado")),
        ("mascota",
         r"\b(mascota\w*|perr\w*|gat[oa]s?|gatit\w*|cachorr\w*|animal\w*|loro|conejo)\b",
         ("reportar_mascota", "ver_mascotas", "ofrecerse_voluntario")),
        ("vivienda",
         r"\b(vivienda\w*|alojamiento\w*|arriendo|alquiler|alquilar|hospedaje|habitacion\w*|cuarto|"
         r"donde (dormir|quedarme|quedarnos)|casa para)\b",
         ("ofrecer_vivienda", "ver_viviendas")),
        ("cercania",
         r"\b(cerca de mi|cerquita|mas cerca\w*|cercan[oa]s?|a cuanto (queda|esta)|que tan lejos|como llego|"
         r"como (puedo )?llegar|distancia|cuanto (me )?(demoro|tardo)|ruta (a|hacia))\b",
         ("lugar_mas_cercano", "ver_puntos_apoyo")),
        ("punto",
         r"\b(puntos? de apoyo|albergue\w*|acopio|farmacia\w*|hospital\w*|veterinari\w*|fundacion\w*|"
         r"refugio\w*)\b",
         ("ver_puntos_apoyo", "registrar_punto_apoyo")),
        ("evento",
         r"\b(evento\w*|jornada\w*|brigada\w*|entrega de (mercados|kits))\b",
         ("ver_eventos", "crear_evento")),
        ("voluntario",
         r"\b(voluntari\w*|quiero ayudar|como (puedo )?ayudar|puedo ayudar|ayudar con|ayudar a|"
         r"necesidades|la (primera|segunda|tercera|cuarta|quinta)|opcion|numero \d)\b",
         ("ver_necesidades", "ofrecerse_voluntario")),
        ("ofrecer",
         r"\b(ofrec\w*|ofrezco|donar|dono|donacion\w*|regalar|prestar|puedo (llevar|dar|transportar)|"
         r"tengo (comida|ropa|agua|carro|camioneta|mercados?|cobijas|medicamentos))\b",
         ("ofrecer_ayuda", "ver_necesidades")),
        ("necesidad",
         r"\b(necesit\w*|me falta|nos falta|no tenemos|no tengo|reportar|reporte|hambre|sed|comida|agua|"
         r"alimento\w*|medicament\w*|medicina\w*|panales|cobija\w*|ropa|abrigo|psicolog\w*)\b",
         ("realizar_reporte", "buscar_ayuda")),
        ("buscar_ayuda",
         r"\b(busco ayuda|quien (me )?(puede )?ayud\w*|donde (consigo|encuentro|hay|puedo)|ayuda disponible)\b",
         ("buscar_ayuda", "ver_puntos_apoyo")),
        ("info",
         r"\b(noticia\w*|aviso\w*|estadistic\w*|impacto|cifras|cuant[oa]s|alerta\w*|sismo\w*|temblor\w*|"
         r"replica\w*)\b",
         ("ver_noticias", "ver_estadisticas", "ver_alerta_temprana")),
        ("buscar",
         r"\b(busca\w*|encuentra\w*|hay algo)\b",
         ("buscar_en_plataforma",)),
        ("navegar",
         r"\b(llevame|lleva|abre|abrir|muestrame|mostrar|ir a|ve a|vamos a|seccion|pantalla|pagina|"
         r"cambia\w*|ciudad|mapa)\b",
         ("ir_a_seccion", "cambiar_ciudad")),
    )
)

# Mensaje sin pistas y sin turno anterior: lo más pedido. El modelo puede repreguntar y el
# siguiente mensaje ya trae palabras clave (≈1 700 tokens en vez de ≈5 800 con las 21).
GENERAL = ("realizar_reporte", "buscar_ayuda", "ofrecer_ayuda", "buscar_en_plataforma", "ir_a_seccion")
_POR_NOMBRE = {t["function"]["name"]: t for t in tools.TOOLS}

# Memoria corta: herramientas pedidas en el último turno de cada sesión.
_ULTIMAS: dict[str, tuple[float, tuple[str, ...]]] = {}
_TTL_S = 30 * 60
_MAX_SESIONES = 2000


@dataclass(frozen=True)
class Ruta:
    intenciones: tuple[str, ...]
    herramientas: tuple[str, ...]
    prioridad: int

    @property
    def emergencia(self) -> bool:
        return "emergencia" in self.intenciones

    @property
    def schemas(self) -> list[dict]:
        return [_POR_NOMBRE[n] for n in self.herramientas]


def normalizar(texto: str) -> str:
    plano = unicodedata.normalize("NFD", texto or "")
    plano = "".join(c for c in plano if unicodedata.category(c) != "Mn").lower()
    return " ".join("".join(c if c.isalnum() else " " for c in plano).split())


def _sin_repetir(nombres: list[str]) -> tuple[str, ...]:
    return tuple(dict.fromkeys(n for n in nombres if n in _POR_NOMBRE))


def _ultimas(session_id: str) -> tuple[str, ...]:
    entrada = _ULTIMAS.get(session_id)
    if not entrada or time.monotonic() - entrada[0] > _TTL_S:
        return ()
    return entrada[1]


def _recordar(session_id: str, herramientas: tuple[str, ...]) -> None:
    if not session_id or not herramientas:
        return
    if len(_ULTIMAS) >= _MAX_SESIONES:
        ahora = time.monotonic()
        viejas = [k for k, (ts, _) in _ULTIMAS.items() if ahora - ts > _TTL_S] or list(_ULTIMAS)[:200]
        for k in viejas:
            _ULTIMAS.pop(k, None)
    _ULTIMAS[session_id] = (time.monotonic(), herramientas)


# La persona quiere registrar algo (o está llenando un registro): va antes que las consultas.
_QUIERE_REGISTRAR = re.compile(
    r"\b(reportar|registrar|perdi\w*|encontre|necesit\w*|ofrec\w*|ofrezco|donar|crear|tengo|me falta|"
    r"nos falta|voluntari\w*|publicar)\b")


def _prioridad(intenciones: tuple[str, ...], texto: str, en_registro: bool) -> int:
    if "emergencia" in intenciones:
        return PRIORIDAD_EMERGENCIA
    if en_registro or _QUIERE_REGISTRAR.search(texto):
        return PRIORIDAD_REGISTRO
    return PRIORIDAD_CONSULTA


def enrutar(mensaje: str, session_id: str = "", pendiente_tool: str | None = None) -> Ruta:
    """Clasifica el mensaje y devuelve las herramientas (y la prioridad) para este turno."""
    texto = normalizar(mensaje)
    intenciones = tuple(nombre for nombre, patron, _ in _INTENCIONES if patron.search(texto))
    propias: list[str] = [pendiente_tool] if pendiente_tool else []
    for nombre, _, herramientas in _INTENCIONES:
        if nombre in intenciones:
            propias.extend(herramientas)
    propias_t = _sin_repetir(propias)
    anteriores = _ultimas(session_id)
    # Se suma el contexto del turno anterior (p. ej. se está llenando un reporte y la persona
    # dice "barrio Chipre"); solo se recuerdan las herramientas pedidas en ESTE turno, así la
    # lista no crece sin fin.
    elegidas = _sin_repetir([*propias_t, *anteriores]) or GENERAL
    _recordar(session_id, propias_t or anteriores)
    # Sin palabras clave pero llenando un registro (p. ej. "barrio Chipre"): conserva la prioridad de registro.
    en_registro = bool(pendiente_tool) or (not propias_t and bool(REGISTROS.intersection(anteriores)))
    return Ruta(intenciones, elegidas, _prioridad(intenciones, texto, en_registro))
