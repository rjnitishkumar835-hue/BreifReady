"""Analysis API route — thin handler, logic lives in the service layer."""

from fastapi import APIRouter

from app.schemas.analysis import AnalysisRequest, AnalysisResponse
from app.services import analysis_service

router = APIRouter(tags=["analysis"])


@router.post(
    "/analyse",
    response_model=AnalysisResponse,
    summary="Analyse a client project request",
)
def analyse(request: AnalysisRequest) -> AnalysisResponse:
    """Extract explicitly stated requirements, vague expressions and gaps
    from a verbatim client request. Rule-based only — no AI is involved."""
    return analysis_service.analyse(request.message)
