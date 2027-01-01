"""Application settings.

Environment-driven so the same code runs in development, tests and (later)
deployment without edits. Every value has a safe default for local use.
"""

import os


def _csv_env(name: str, default: str) -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


class Settings:
    app_name = os.getenv("BRIEFREADY_APP_NAME", "BriefReady API")
    app_version = os.getenv("BRIEFREADY_APP_VERSION", "0.1.0")
    api_prefix = os.getenv("BRIEFREADY_API_PREFIX", "/api")

    # Only the Vite dev server is allowed to call the API directly.
    # (In development the browser normally goes through the Vite proxy instead.)
    cors_origins = _csv_env(
        "BRIEFREADY_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    )


settings = Settings()
