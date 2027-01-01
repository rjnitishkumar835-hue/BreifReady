"""Pydantic schemas for the brief generator and clarification engine (Phase 3).

All Phase 3 models reuse the Phase 2 analysis vocabulary so evidence and
category names stay identical across the whole workflow.
"""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.analysis import AnalysisRequest, AnalysisResponse, Category

# How a requirement is classified.
#   confirmed — explicitly stated and supported by original evidence
#   unclear   — contains vague or ambiguous wording (never treated as confirmed)
#   missing   — information that was not supplied at all
Classification = Literal["confirmed", "unclear", "missing"]

# Brief section availability. Anything unavailable renders as "To be confirmed".
BriefStatus = Literal["confirmed", "to_be_confirmed"]

# Checklist lifecycle — changing status never alters text or evidence.
ChecklistStatus = Literal["pending", "reviewed", "completed"]

# Question priority by impact on scope, budget and timeline.
Priority = Literal["high", "medium", "low"]


class ClassifiedRequirement(BaseModel):
    """A Phase 2 requirement with its Phase 3 classification."""

    id: str
    classification: Classification
    category: Category
    categories: list[Category] = Field(default_factory=list)
    text: str
    evidence: str | None = None
    reason: str


class BriefItem(BaseModel):
    """One line of a brief section. `evidence` is null when the line is a
    derived summary rather than a quote — it is never invented."""

    text: str
    evidence: str | None = None


class BriefSection(BaseModel):
    """A single brief section. When `status` is "to_be_confirmed" the
    `display` value is exactly "To be confirmed" and `items` is empty."""

    key: str
    title: str
    status: BriefStatus
    display: str
    items: list[BriefItem]


class ProjectBrief(BaseModel):
    """The generated, editable project brief."""

    sections: list[BriefSection]


class ClarificationQuestion(BaseModel):
    """A question for the client, generated from unclear or missing
    information. Questions are never presented as confirmed requirements."""

    id: str
    priority: Priority
    source: Literal["missing", "unclear"]
    category: Category
    question: str
    basis: str
    evidence: str | None = None


class ChecklistItem(BaseModel):
    """One checklist row. `status` is the only mutable field."""

    id: str
    classification: Classification
    category: Category
    text: str
    evidence: str | None = None
    reason: str
    status: ChecklistStatus = "pending"


class BriefWorkspaceResponse(BaseModel):
    """Everything the Phase 3 workspace needs, generated in one pass."""

    analysis: AnalysisResponse
    brief: ProjectBrief
    questions: list[ClarificationQuestion]
    checklist: list[ChecklistItem]


class ChecklistUpdate(BaseModel):
    """A single status change. Only the id is client-supplied; text and
    evidence always come from the server's own regeneration."""

    id: str = Field(min_length=1, max_length=200)
    status: ChecklistStatus


class ChecklistUpdateRequest(AnalysisRequest):
    """Inherits the Phase 2 message validation (non-empty, ≤ 8000 chars)."""

    updates: list[ChecklistUpdate] = Field(default_factory=list)


class ChecklistResponse(BaseModel):
    checklist: list[ChecklistItem]
