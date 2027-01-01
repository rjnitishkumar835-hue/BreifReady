"""BriefReady FastAPI application entry point.

Run locally with:
    uvicorn app.main:app --reload
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import analysis, brief, health
from app.core.config import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup/shutdown hooks will host validation services in later phases.
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "BriefReady converts unclear client project requests into structured, "
        "editable project briefs. Principle: no guess should become a project "
        "requirement."
    ),
    lifespan=lifespan,
)

# CORS is a safety net for direct browser-to-backend calls; the primary
# development path is the Vite proxy (same-origin /api requests).
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, prefix=settings.api_prefix)
app.include_router(analysis.router, prefix=settings.api_prefix)
app.include_router(brief.router, prefix=settings.api_prefix)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """Return clear, field-level validation messages instead of raw Pydantic output."""
    errors = []
    for error in exc.errors():
        field = ".".join(str(part) for part in error["loc"][1:]) or "body"
        message = error["msg"].removeprefix("Value error, ")
        errors.append({"field": field, "message": message})
    return JSONResponse(
        status_code=422,
        content={"status": "error", "message": "Validation failed", "errors": errors},
    )


@app.get("/", include_in_schema=False)
def root() -> dict:
    """Convenience pointer to the API's entry points."""
    return {
        "service": settings.app_name,
        "version": settings.app_version,
        "health": f"{settings.api_prefix}/health",
        "analyse": f"{settings.api_prefix}/analyse",
        "brief": f"{settings.api_prefix}/brief",
        "checklist": f"{settings.api_prefix}/checklist",
        "docs": "/docs",
    }
