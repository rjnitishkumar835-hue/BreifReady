"""Brief + checklist API routes — thin handlers; logic lives in services."""

from fastapi import APIRouter, HTTPException

from app.schemas.analysis import AnalysisRequest
from app.schemas.brief import (
    BriefWorkspaceResponse,
    ChecklistResponse,
    ChecklistUpdateRequest,
)
from app.services import analysis_service, brief_service

router = APIRouter(tags=["brief"])


@router.post(
    "/brief",
    response_model=BriefWorkspaceResponse,
    summary="Generate the Phase 3 workspace from a client request",
)
def generate_brief(request: AnalysisRequest) -> BriefWorkspaceResponse:
    """Run the Phase 2 analysis once and derive the classified checklist,
    project brief and clarification questions from it. Rule-based only."""
    analysis = analysis_service.analyse(request.message)
    return brief_service.build_workspace(analysis)


@router.post(
    "/checklist",
    response_model=ChecklistResponse,
    summary="Apply checklist status updates",
)
def update_checklist(request: ChecklistUpdateRequest) -> ChecklistResponse:
    """Apply status changes to a freshly regenerated checklist. The server
    owns text and evidence, so a status update can never alter them."""
    analysis = analysis_service.analyse(request.message)
    checklist = brief_service.build_checklist(
        analysis, brief_service.classify(analysis)
    )
    try:
        updated = brief_service.apply_updates(checklist, request.updates)
    except brief_service.ChecklistUpdateError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return ChecklistResponse(checklist=updated)
