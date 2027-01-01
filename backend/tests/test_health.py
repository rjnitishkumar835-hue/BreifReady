"""Smoke tests for the Phase 1 API surface.

Run from the backend/ directory:
    python -m pytest
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint_returns_ok():
    response = client.get("/api/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "BriefReady API"
    assert body["version"]
    assert body["timestamp"]


def test_root_endpoint_points_to_health():
    response = client.get("/")

    assert response.status_code == 200
    body = response.json()
    assert body["health"] == "/api/health"
    assert body["docs"] == "/docs"


def test_unknown_api_path_returns_404():
    response = client.get("/api/does-not-exist")

    assert response.status_code == 404
