#!/usr/bin/env python3
"""Lee la consola serie del nodo (desarrollo).

    docker exec espfix python /work/esp32/tools/serial-log.py [segundos] [puerto]

Imprime lo que el ESP32 escribe por USB (incluye una línea por cada petición
HTTP: "[HTTP] POST /api/sos -> 200").
"""
import sys
import time

import serial

SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 20.0
PORT = sys.argv[2] if len(sys.argv) > 2 else "/dev/ttyUSB0"

link = serial.Serial(PORT, 115200, timeout=0.5)
end = time.time() + SECONDS
try:
    while time.time() < end:
        chunk = link.read(4096)
        if chunk:
            sys.stdout.write(chunk.decode("utf-8", "replace"))
            sys.stdout.flush()
finally:
    link.close()
