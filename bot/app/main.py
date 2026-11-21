"""API del bot Sísmico de Monitor sísmico.

Endpoints:
- GET  /health  → estado del servicio
- POST /chat    → conversación (mensaje + historial + contexto) → respuesta + payload
"""
import logging
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import budget, config, deepseek, llm

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("bot.main")

app = FastAPI(
    title="Monitor sísmico Bot API (Sísmico)",
    description=(
        "Chatbot solidario con function calling: registra, consulta y navega por toda la "
        "plataforma (necesidades, ofrecimientos, mascotas, daños, viviendas, puntos de apoyo, "
        "eventos, voluntariado, impacto y alerta temprana). Se usa por chat o por voz."
    ),
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class HistoryMessage(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str


class Contexto(BaseModel):
    ciudad: str | None = Field(default=None, max_length=40)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    # Id anónimo del navegador: los registros hechos por chat aparecen en "Mis reportes".
    visitor_id: str | None = Field(default=None, max_length=64)
    # La persona habla y la respuesta se lee en voz alta: respuestas más cortas.
    modo_voz: bool = False


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    history: list[HistoryMessage] = Field(default_factory=list)
    contexto: Contexto | None = None


class ChatResponse(BaseModel):
    reply: str
    session_id: str
    payload: dict = Field(default_factory=dict)


@app.get("/health")
async def health():
    api_key = await config.get_api_key()
    return {
        "status": "ok",
        "model": config.DEEPSEEK_MODEL,
        "api_key_configurada": bool(api_key),
        # Proveedores del modelo en orden de uso (sin claves: solo sus 4 últimos caracteres).
        "proveedores": llm.describe(),
        # Peticiones esperando cupo del modelo (cola con prioridad: emergencias primero).
        "en_cola": llm.cola(),
        "budget": budget.status(api_key),
    }


@app.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    api_key = await config.get_api_key()
    if not api_key and not llm.SLOTS:
        raise HTTPException(
            status_code=503,
            detail=(
                "No hay proveedor del modelo configurado "
                "(GROQ_API_KEYS_BOT, DEEPSEEK_API_KEY_BOT o la clave administrada en el panel)"
            ),
        )

    session_id = req.session_id or str(uuid.uuid4())
    history = [h.model_dump() for h in req.history]
    contexto = req.contexto.model_dump() if req.contexto else None

    try:
        result = await deepseek.chat_with_tools(
            session_id=session_id,
            user_message=req.message,
            api_key=api_key,
            history=history,
            contexto=contexto,
        )
    except budget.BudgetExceeded as exc:
        # 429: el widget muestra este mensaje tal cual.
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except deepseek.LLMBusy as exc:
        # El proveedor siguió saturado tras los reintentos: mensaje claro (se lee también en voz alta).
        log.warning("Modelo saturado tras reintentos: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Estoy recibiendo muchas consultas en este momento; inténtalo de nuevo en unos segundos",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("Error procesando chat")
        raise HTTPException(status_code=502, detail=f"Error del proveedor de IA: {exc}") from exc

    return ChatResponse(
        reply=result["reply"],
        session_id=session_id,
        payload=result.get("payload") or {},
    )
