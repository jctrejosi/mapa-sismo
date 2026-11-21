"""Guardas contra alucinaciones en el texto LIBRE del modelo.

Toda cifra larga (teléfonos, documentos), código (PIN, radicado) o enlace que
aparezca en la respuesta debe estar respaldado por la conversación o por los
resultados de las herramientas de este turno. Si no, el modelo lo inventó.
"""
from __future__ import annotations

import re

# Cifras de 5 o más dígitos, aunque vengan agrupadas ("310 381 72 13", "310-381-7213").
_NUMERO = re.compile(r"\d(?:\d|[ .\-](?=\d))+")
_CODIGO = re.compile(r"\b(?:pin|c[oó]digo|radicado)\b\D{0,15}?([A-Z]*-?\d[\dA-Z\-]{2,})", re.IGNORECASE)
_ENLACE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_FRASES = re.compile(r"(?<=[.!?\n])\s+")
MIN_DIGITOS = 5


def _digitos(valor: str) -> str:
    return "".join(c for c in valor if c.isdigit())


def _cifras(texto: str) -> list[str]:
    return [d for d in (_digitos(m) for m in _NUMERO.findall(texto)) if len(d) >= MIN_DIGITOS]


def sin_respaldo(respuesta: str, evidencia: str) -> list[str]:
    """Datos de la respuesta que no aparecen en la evidencia (vacío = todo respaldado)."""
    evidencia_cifras = " ".join(_cifras(evidencia))
    evidencia_plana = evidencia.lower()
    evidencia_digitos = _digitos(evidencia)
    faltan = [c for c in _cifras(respuesta) if c not in evidencia_cifras]
    for codigo in _CODIGO.findall(respuesta):
        digitos = _digitos(codigo)
        if codigo.lower() not in evidencia_plana and digitos not in evidencia_digitos:
            faltan.append(codigo)
    faltan += [e for e in _ENLACE.findall(respuesta) if e.lower() not in evidencia_plana]
    return list(dict.fromkeys(faltan))


def quitar_no_respaldado(respuesta: str, datos: list[str]) -> str:
    """Quita las frases que contienen datos inventados (último recurso)."""
    def inventada(frase: str) -> bool:
        plana = frase.lower()
        digitos = _digitos(frase)
        return any(d.lower() in plana or (d.isdigit() and d in digitos) for d in datos)

    frases = [f for f in _FRASES.split(respuesta) if f.strip() and not inventada(f)]
    return " ".join(frases).strip()
