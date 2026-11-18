"""Configuración del bot desde variables de entorno."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY_BOT", "")
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-flash")
DEEPSEEK_API_URL = os.getenv("DEEPSEEK_API_URL", "https://api.deepseek.com")
DEEPSEEK_TIMEOUT = float(os.getenv("DEEPSEEK_TIMEOUT", "45"))
# El modo "thinking" de deepseek-flash cuesta más tokens de salida y obliga a
# devolver reasoning_content; el bot usa el modo normal (desactivado).
DEEPSEEK_THINKING = os.getenv("DEEPSEEK_THINKING", "disabled").strip().lower() == "enabled"

# Backend de Monitor sísmico (NestJS): el bot guarda/consulta a través de su API
BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:3000").rstrip("/")
BACKEND_TIMEOUT = float(os.getenv("BACKEND_TIMEOUT", "20"))

PORT = int(os.getenv("BOT_API_PORT", "8000"))
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGIN", "http://localhost:8080,http://localhost:8081,http://localhost:8443").split(",")
    if o.strip()
]

MAX_HISTORY = int(os.getenv("BOT_MAX_HISTORY", "12"))
MAX_TOKENS = int(os.getenv("BOT_MAX_TOKENS", "2000"))
MAX_TOOL_ROUNDS = int(os.getenv("BOT_MAX_TOOL_ROUNDS", "6"))

# ── Control de gasto diario ──────────────────────────────────────────────
# Presupuesto en USD por día (UTC). Al alcanzarlo, /chat responde 429.
BOT_DAILY_BUDGET_USD = float(os.getenv("BOT_DAILY_BUDGET_USD", "0.20"))
# Tope duro de tokens por día. Si es 0 se deriva del presupuesto usando el
# precio de salida en hora pico (el caso más caro): $0.20 / $1.20 por 1M.
BOT_DAILY_TOKEN_LIMIT = int(os.getenv("BOT_DAILY_TOKEN_LIMIT", "0"))
# Archivo JSON donde se persiste el consumo del día (sobrevive reinicios).
BOT_USAGE_FILE = os.getenv(
    "BOT_USAGE_FILE", str(Path(__file__).resolve().parent.parent / ".usage.json")
)
# Tarifas oficiales deepseek-flash por 1M de tokens (USD).
# Fuente: https://api-docs.deepseek.com/quick_start/pricing
BOT_PRICE_HIT_OFFPEAK = float(os.getenv("BOT_PRICE_HIT_OFFPEAK", "0.003"))
BOT_PRICE_HIT_PEAK = float(os.getenv("BOT_PRICE_HIT_PEAK", "0.006"))
BOT_PRICE_MISS_OFFPEAK = float(os.getenv("BOT_PRICE_MISS_OFFPEAK", "0.15"))
BOT_PRICE_MISS_PEAK = float(os.getenv("BOT_PRICE_MISS_PEAK", "0.30"))
BOT_PRICE_OUTPUT_OFFPEAK = float(os.getenv("BOT_PRICE_OUTPUT_OFFPEAK", "0.60"))
BOT_PRICE_OUTPUT_PEAK = float(os.getenv("BOT_PRICE_OUTPUT_PEAK", "1.20"))
