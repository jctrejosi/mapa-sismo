"""Configuración del bot desde variables de entorno."""
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()


# `shared/` (clave administrada y presupuesto) vive en la raíz del repo. Se
# agrega al sys.path para poder importarlo desde cualquier distribución
# (repo local, contenedor de deploy, etc.).
def _bootstrap_shared() -> None:
    for parent in Path(__file__).resolve().parents:
        if (parent / "shared" / "llm_key.py").is_file():
            if str(parent) not in sys.path:
                sys.path.insert(0, str(parent))
            return
    raise ImportError("No se encontró shared/llm_key.py")


_bootstrap_shared()

from shared.llm_key import resolve_api_key  # noqa: E402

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

# Token para el endpoint interno que entrega la API key administrada desde el
# panel. Si no se define, se usa ADMIN_PASSWORD (mismo contenedor/proceso).
INTERNAL_TOKEN = os.getenv("INTERNAL_TOKEN", "").strip() or os.getenv("ADMIN_PASSWORD", "").strip()


async def get_api_key() -> str:
    """Clave efectiva: la administrada en el panel o, si no hay, la del .env."""
    return await resolve_api_key(DEEPSEEK_API_KEY, backend_url=BACKEND_URL, token=INTERNAL_TOKEN)

PORT = int(os.getenv("BOT_API_PORT", "8000"))
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGIN", "http://localhost:8080,http://localhost:8081,http://localhost:8443").split(",")
    if o.strip()
]

# Historial que ve el modelo: los últimos N mensajes, y los largos (listados) recortados.
MAX_HISTORY = int(os.getenv("BOT_MAX_HISTORY", "8"))
MAX_HISTORY_CHARS = int(os.getenv("BOT_MAX_HISTORY_CHARS", "500"))
MAX_TOKENS = int(os.getenv("BOT_MAX_TOKENS", "2000"))
MAX_TOOL_ROUNDS = int(os.getenv("BOT_MAX_TOOL_ROUNDS", "6"))


def _csv(name: str, default: str = "") -> list[str]:
    return [v.strip() for v in os.getenv(name, default).split(",") if v.strip()]


# ── Proveedores del modelo (ver app/llm.py) ──────────────────────────
# Orden de uso; si uno falla (límite, sin saldo, caída) se pasa al siguiente.
LLM_PROVIDERS = _csv("LLM_PROVIDERS", "groq,openrouter")
# Groq: varias claves y modelos; cada combinación tiene su propio límite gratuito.
GROQ_API_URL = os.getenv("GROQ_API_URL", "https://api.groq.com/openai/v1").rstrip("/")
GROQ_API_KEYS = _csv("GROQ_API_KEYS_BOT")
GROQ_LLM_MODELS = _csv("GROQ_LLM_MODELS", "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b")
# Groq descuenta max_tokens del límite por minuto: las respuestas de Sísmico son cortas.
GROQ_MAX_TOKENS = int(os.getenv("GROQ_MAX_TOKENS", "900"))
# Cupo de tokens por minuto de cada combinación clave × modelo antes de conocer el real
# (Groq lo informa en las cabeceras x-ratelimit-* de cada respuesta y se actualiza solo).
GROQ_TPM_DEFAULT = int(os.getenv("GROQ_TPM_DEFAULT", "8000"))
# Temperatura baja: con herramientas, menos creatividad = menos datos inventados.
LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", "0.1"))
# Espera máxima en la cola del modelo según prioridad (segundos): emergencias, registros, consultas.
LLM_WAIT_EMERGENCIA_S = float(os.getenv("LLM_WAIT_EMERGENCIA_S", "25"))
LLM_WAIT_REGISTRO_S = float(os.getenv("LLM_WAIT_REGISTRO_S", "15"))
LLM_WAIT_CONSULTA_S = float(os.getenv("LLM_WAIT_CONSULTA_S", "10"))

# El presupuesto diario (shared/llm_budget) se lleva por clave; si no hay clave de
# OpenRouter se usa la primera de Groq.
BUDGET_KEY = DEEPSEEK_API_KEY or (GROQ_API_KEYS[0] if GROQ_API_KEYS else "")
