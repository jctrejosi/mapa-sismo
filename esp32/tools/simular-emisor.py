#!/usr/bin/env python3
"""Simula un teléfono con la APK emitiendo SOS al nodo "sismico" (desarrollo).

Sirve para comprobar que la señal sale y queda en la cola del nodo sin
necesidad de dos celulares.

    python3 simular-emisor.py [ip-nodo] [intervalo-seg] [veces]

Ejemplo desde el contenedor (con el PC en la red del nodo):

    docker exec espfix python /work/esp32/tools/simular-emisor.py 192.168.4.1 4 3

Luego mira la cola:

    curl http://192.168.4.1/api/sos
"""
import json
import random
import sys
import time
import urllib.request

NODE = sys.argv[1] if len(sys.argv) > 1 else "192.168.4.1"
INTERVAL = float(sys.argv[2]) if len(sys.argv) > 2 else 5.0
TIMES = int(sys.argv[3]) if len(sys.argv) > 3 else 3

MENSAJES = [
    ("Necesidad urgente", "Estamos atrapados en el segundo piso, hay dos personas heridas"),
    ("Sector afectado", "Edificio con grietas, no podemos salir por la escalera"),
    ("Necesidad urgente", "Necesitamos agua y medicamentos para un adulto mayor"),
]


def post(payload):
    request = urllib.request.Request(
        f"http://{NODE}/api/sos",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=6) as response:
        return response.read().decode("utf-8")


def main() -> None:
    print(f"emitir -> http://{NODE}/api/sos ({TIMES} mensajes cada {INTERVAL}s)")
    for i in range(TIMES):
        tipo, descripcion = MENSAJES[i % len(MENSAJES)]
        payload = {
            "id": f"sim-{int(time.time() * 1000)}",
            "kind": "sos",
            "tipo": tipo,
            "descripcion": descripcion,
            "lat": 5.06889 + random.uniform(-0.001, 0.001),
            "lng": -75.51738 + random.uniform(-0.001, 0.001),
            "ts": int(time.time() * 1000),
        }
        try:
            print(f"  [{i + 1}/{TIMES}] {tipo}: {post(payload)}")
        except Exception as exc:  # red caída o nodo ausente
            print(f"  [{i + 1}/{TIMES}] error: {exc}")
        if i + 1 < TIMES:
            time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
