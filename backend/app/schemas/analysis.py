"""Pydantic schemas for the project request analysis API."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

# Hard limit on submitted requests. Enforced in the request validator.
MAX_MESSAGE_LENGTH = 8000

# The ten extraction categories. Fixed vocabulary keeps the response consistent.
Category = Literal[
    "project_type",
    "pages_or_sections",
    "features_and_functionality",
    "design_requirements",
    "deadline_and_time_constraints",
    "budget_and_pricing",
    "content_requirements",
    "responsibilities",
    "technical_constraints",
    "other_deliverables",
]


class AnalysisRequest(BaseModel):
    """Incoming analysis request containing the verbatim client message."""

    message: str = Field(
        description="The original client project request, pasted verbatim.",
        examples=["We need a website for our bakery with a contact form, ready by March."],
    )

    @field_validator("message")
    @classmethod
    def _validate_message(cls, value: str) -> str:
        """Reject empty/whitespace-only input and enforce the length limit
        with clear, human-readable messages."""
        if not value.strip():
            raise ValueError("message must not be empty or contain only whitespace.")
        if len(value) > MAX_MESSAGE_LENGTH:
            raise ValueError(
                f"message must be at most {MAX_MESSAGE_LENGTH} characters; "
                f"received {len(value)}."
            )
        return value


class RequirementItem(BaseModel):
    """One explicitly stated requirement, with its supporting evidence.

    `requirement` and `evidence` are always exact substrings of the
    submitted message — nothing is rewritten or invented.
    """

    category: Category
    # Primary category remains backward-compatible; tags preserve legitimate
    # cross-category meaning without creating duplicate requirement records.
    categories: list[Category] = Field(default_factory=list)
    requirement: str
    evidence: str
    evidence_quotes: list[str] = Field(default_factory=list)
    source_start: int | None = None
    source_end: int | None = None


class VagueExpression(BaseModel):
    """A vague expression found in the request, with the reason it needs
    clarification. `evidence` is the exact sentence containing it."""

    expression: str
    reason: str
    evidence: str


class UnspecifiedItem(BaseModel):
    """A category with no stated information. `evidence` is explicitly
    unavailable (null) because nothing was stated — it is never invented."""

    category: Category
    note: str
    evidence: str | None = None


class ProjectOverview(BaseModel):
    """High-level, factual summary built only from extracted information."""

    project_title: str | None = None
    project_type: str | None = None
    project_types: list[str] = Field(default_factory=list)
    project_type_evidence: str | None = None
    summary: str


class CoverageReport(BaseModel):
    """Validation output proving the analysis was checked against the source."""

    status: Literal["complete", "review_required"] = "complete"
    source_segments: int = 0
    represented_segments: int = 0
    unrepresented_segments: list[str] = Field(default_factory=list)
    unsupported_requirements: list[str] = Field(default_factory=list)
    duplicate_groups: list[list[str]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ProcessingStatus(BaseModel):
    """Outcome of the analysis run."""

    status: Literal["completed", "failed"] = "completed"
    requirements_extracted: int
    vague_expressions_found: int
    unspecified_categories: int
    warnings: list[str] = Field(default_factory=list)


class DependencyItem(BaseModel):
    """A potential dependency triggered by an explicitly stated requirement.

    Never treated as a confirmed requirement — surfaced strictly as
    "Potential Dependencies — To Be Confirmed".
    """

    id: str
    category: Category
    trigger: str
    dependency: str
    reason: str
    evidence: str
    priority: Literal["high", "medium", "low"] = "medium"
    classification: Literal["potential_dependency"] = "potential_dependency"


class ConflictItem(BaseModel):
    """Two incompatible or contradictory statements in the same request.

    Always surfaced as "Unresolved Conflict — Requires Client Confirmation".
    Neither side is chosen automatically.
    """

    id: str
    category: Literal["deadline", "budget", "scope", "responsibilities", "date"]
    statement_a: str
    statement_b: str
    evidence_a: str
    evidence_b: str
    explanation: str
    resolution_question: str
    priority: Literal["high", "medium", "low"] = "high"
    classification: Literal["unresolved_conflict"] = "unresolved_conflict"


class AnalysisResponse(BaseModel):
    """Structured analysis of a client project request."""

    original_request: str
    project_overview: ProjectOverview
    extracted_requirements: list[RequirementItem]
    vague_expressions: list[VagueExpression]
    unspecified_information: list[UnspecifiedItem]
    processing_status: ProcessingStatus
    dependencies: list[DependencyItem] = Field(default_factory=list)
    conflicts: list[ConflictItem] = Field(default_factory=list)
    coverage: CoverageReport = Field(default_factory=CoverageReport)
