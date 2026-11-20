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

MAX_HISTORY = int(os.getenv("BOT_MAX_HISTORY", "12"))
MAX_TOKENS = int(os.getenv("BOT_MAX_TOKENS", "2000"))
MAX_TOOL_ROUNDS = int(os.getenv("BOT_MAX_TOOL_ROUNDS", "6"))
