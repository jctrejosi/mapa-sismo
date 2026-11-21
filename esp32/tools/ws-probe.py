#!/usr/bin/env python3
"""Sonda del WebSocket del nodo "sismico" (desarrollo).

Se conecta a ws://<nodo>:81, imprime el saludo y los eventos que lleguen.
Uso (desde el contenedor con /work montado):

    docker exec espfix python /work/esp32/tools/ws-probe.py [ip] [segundos]

Mientras corre, lanza un SOS con curl y verás el evento:
    curl -X POST http://192.168.4.1/api/sos -H 'Content-Type: application/json' \
         -d '{"id":"ws-1","kind":"sos","lat":5.07,"lng":-75.51}'
"""
import asyncio
import sys

try:
    import websockets
except ImportError:
    sys.exit("falta el paquete: pip install websockets")

NODE = sys.argv[1] if len(sys.argv) > 1 else "192.168.4.1"
SECONDS = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0


async def main() -> None:
    uri = f"ws://{NODE}:81"
    async with websockets.connect(uri) as ws:
        print(f"conectado a {uri}")
        loop = asyncio.get_running_loop()
        end = loop.time() + SECONDS
        while True:
            remaining = end - loop.time()
            if remaining <= 0:
                print("fin del sondeo")
                return
            try:
                message = await asyncio.wait_for(ws.recv(), remaining)
            except asyncio.TimeoutError:
                print("fin del sondeo")
                return
            print(f"<- {message}")


asyncio.run(main())
