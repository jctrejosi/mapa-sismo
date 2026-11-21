"""Herramientas de Sísmico (function calling) contra el backend de Monitor sísmico.

Cubren todo lo que ofrece la plataforma, para poder usarla por voz o por chat:
  - reportes.py     → registrar (necesidades, ofrecimientos, mascotas, daños,
                      viviendas, puntos de apoyo, eventos, voluntariado)
  - confirmacion.py → ningún registro se sube sin que la persona lo confirme con «sí»
  - consultas.py    → consultar (ayuda disponible, listados, impacto, buscador,
                      radicados, alerta temprana)
  - navegacion.py   → mover la interfaz (abrir secciones, cambiar de ciudad)
"""
from . import confirmacion, consultas, navegacion, reportes

# Lo que puede llamar el modelo: los registros pasan por la confirmación (no guardan directo).
FUNCTION_MAP = {**confirmacion.FUNCTIONS, **consultas.FUNCTIONS, **navegacion.FUNCTIONS}
TOOLS = [*reportes.TOOLS, *consultas.TOOLS, *navegacion.TOOLS]

__all__ = ["FUNCTION_MAP", "TOOLS", "confirmacion"]
