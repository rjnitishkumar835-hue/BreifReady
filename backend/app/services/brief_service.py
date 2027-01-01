"""Brief generator and clarification engine (Phase 3).

Consumes the Phase 2 analysis result and produces:

1. Classification of every requirement into confirmed / unclear / missing.
2. A structured project brief whose unavailable fields read "To be confirmed".
3. Prioritised client clarification questions (deduplicated by id).
4. An editable checklist whose only mutable field is `status`.

Rules (project principle: "No guess should become a project requirement"):

- Vague or ambiguous wording is NEVER classified as confirmed.
- Missing information is displayed as "To be confirmed" — never filled in.
- Evidence strings are copied verbatim from the Phase 2 analysis and are
  never modified by classification, brief generation or status updates.
- No LLM is used; everything is deterministic and rule-based.
"""

import re

from app.schemas.analysis import AnalysisResponse, Category, VagueExpression
from app.schemas.brief import (
    BriefItem,
    BriefSection,
    BriefWorkspaceResponse,
    ChecklistItem,
    ChecklistUpdate,
    ClarificationQuestion,
    ClassifiedRequirement,
    Priority,
    ProjectBrief,
)
from app.services.analysis_service import split_clauses, split_sentences

# --------------------------------------------------------------------------------------
# Detection rules layered on top of the Phase 2 output
# --------------------------------------------------------------------------------------

# Ambiguity markers beyond Phase 2's vague-expression dictionary.
_AMBIGUITY = re.compile(
    r"\b(?:maybe|perhaps|not\s+sure|unsure|tbd|to\s+be\s+decided|unclear|unknown|"
    r"whatever|somehow|kind\s+of|sort\s+of|if\s+possible|ideally|guess)\b",
    re.IGNORECASE,
)

# Explicit goal language — the only source for the "Project objectives" section.
_GOAL = re.compile(
    r"\b(?:the\s+)?(?:goal|objective|purpose|aim|idea)\s+(?:is|are|would\s+be)\b"
    r"|\bwe\s+(?:want|hope|aim|plan)\s+to\b"
    r"|\bi\s+want\s+to\s+(?:develop|build|create|launch)\b"
    r"|\bin\s+order\s+to\b|\bso\s+that\b"
    r"|\bour\s+(?:goal|objective|aim|purpose)\b",
    re.IGNORECASE,
)

# Responsibility attribution: action-first, then subject presence.
_DEV_ACTION = re.compile(
    r"\byou\s+(?:will|shall|should|must|need\s+to|handle|take\s+care\s+of|provide|"
    r"develop|build|design|manage|set\s+up|host|code|implement)\b"
    r"|\b(?:your|the\s+developer'?s?)\s+team\b"
    r"|\b(?:developer|developers|dev\s+team|contractor|agency)\s+"
    r"(?:will|should|must|shall|handles?|manages?|performs?|completes?|does)\b"
    r"|\bwe\s+(?:need|want|expect|ask)\s+you\s+to\b"
    r"|\bplease\s+(?:build|handle|develop|design|manage|create|implement|host)\b"
    r"|\byour\s+(?:job|role|responsibility|task)\b",
    re.IGNORECASE,
)
_CLIENT_ACTION = re.compile(
    r"\b(?:we|our)\s+(?:will|shall|can|are\s+(?:going|planning)\s+to|would\s+like\s+to|"
    r"plan\s+to|need\s+to|must|should|are\s+going\s+to)\s+"
    r"(?:provide|supply|write|create|prepare|handle|manage|take\s+care\s+of|deliver|"
    r"send|upload|approve|review|sign|host)\b"
    r"|\bwe\s+(?:will|do)\s+provide\b"
    r"|\b(?:the\s+)?(?:client|customer)\s+(?:will|should|must|shall|provides?|supplies?)\b"
    r"|\bour\s+(?:content|team|job|role|responsibility|task)\b",
    re.IGNORECASE,
)
_DEV_SUBJECT = re.compile(r"\b(?:you|your|developer|developers|dev\s+team|contractor|agency)\b", re.IGNORECASE)
_CLIENT_SUBJECT = re.compile(r"\b(?:we|our|us|client|clients|customer|customers|they|them)\b", re.IGNORECASE)

# --------------------------------------------------------------------------------------
# Question templates
# --------------------------------------------------------------------------------------

# Priority by impact on scope, budget and timeline.
_MISSING_PRIORITY: dict[str, Priority] = {
    "budget_and_pricing": "high",
    "deadline_and_time_constraints": "high",
    "project_type": "medium",
    "pages_or_sections": "medium",
    "features_and_functionality": "medium",
    "responsibilities": "medium",
    "technical_constraints": "medium",
    "design_requirements": "low",
    "content_requirements": "low",
    "other_deliverables": "low",
}

_MISSING_QUESTIONS: dict[str, str] = {
    "project_type": "What type of project do you need (for example: website, web app, online store, or mobile app)?",
    "pages_or_sections": "Which pages or sections must the project include (please list them)?",
    "features_and_functionality": "Which features and functionality are must-haves for the first release?",
    "design_requirements": "Do you have design requirements or references (colours, fonts, brand guidelines, example sites)?",
    "deadline_and_time_constraints": "Is there a fixed deadline or launch date for this project?",
    "budget_and_pricing": "What budget range has been approved for this project?",
    "content_requirements": "Who will provide the content (text, images, logos), and is it ready?",
    "responsibilities": "What responsibilities will the client handle, and what should the developer handle?",
    "technical_constraints": "Are there technical constraints (platform, hosting, browsers, integrations, compliance)?",
    "other_deliverables": "Are there other deliverables expected (documentation, training, maintenance, source files)?",
}

# Keyed by normalised (lowercase, single-spaced) vague expression.
# Value: (question, priority, default category) — the category is only used
# when the expression does not appear inside any extracted requirement.
_VAGUE_QUESTIONS: dict[str, tuple[str, Priority, Category]] = {
    "modern": ("Could you share examples of existing websites you consider “modern”, so we can confirm the intended visual direction?", "low", "design_requirements"),
    "simple": ("When you say “simple”, do you mean fewer features, a simpler visual design, or both?", "medium", "design_requirements"),
    "nice": ("What specific visual style or examples match what you mean by “nice”?", "low", "design_requirements"),
    "good": ("What measurable criteria define a “good” outcome for this project?", "low", "design_requirements"),
    "great": ("What measurable quality expectations define “great” for this project?", "low", "design_requirements"),
    "user friendly": ("Which users should find the product user-friendly, and which tasks must be easy for them?", "medium", "design_requirements"),
    "professional": ("Which brand guidelines or reference sites define “professional” for this project?", "low", "design_requirements"),
    "professional looking": ("Which brand guidelines or reference sites define “professional-looking” for this project?", "low", "design_requirements"),
    "fast": ("What does “fast” mean for this project — a target load time, specific devices, or expected traffic?", "high", "technical_constraints"),
    "high quality": ("What acceptance criteria or review standards define “high quality” for this project?", "medium", "other_deliverables"),
    "robust": ("What reliability, error-handling, or uptime expectations should we plan for?", "medium", "technical_constraints"),
    "reliable": ("What uptime, backup, or recovery expectations define “reliable” for this project?", "medium", "technical_constraints"),
    "lightweight": ("Are there target bundle sizes, page weights, or device constraints for “lightweight”?", "low", "technical_constraints"),
    "secure": ("Which specific security requirements apply (for example: authentication, encryption, roles, or compliance)?", "high", "technical_constraints"),
    "efficient": ("Which metric defines “efficient” — load time, workflow steps, or operating cost?", "medium", "technical_constraints"),
    "optimized": ("What should be optimized specifically (SEO, load time, mobile experience, or conversions)?", "medium", "technical_constraints"),
    "affordable": ("What budget range should we treat as “affordable” for this project?", "high", "budget_and_pricing"),
    "cheap": ("What is the lowest budget you consider acceptable, and what must that budget cover?", "high", "budget_and_pricing"),
    "budget friendly": ("What explicit budget range should we treat as “budget-friendly”?", "high", "budget_and_pricing"),
    "asap": ("Since “ASAP” cannot be scheduled, what concrete deadline should we plan for?", "high", "deadline_and_time_constraints"),
    "as soon as possible": ("Since “as soon as possible” cannot be scheduled, what concrete deadline should we plan for?", "high", "deadline_and_time_constraints"),
    "soon": ("What concrete target date should we plan for instead of “soon”?", "high", "deadline_and_time_constraints"),
    "shortly": ("What concrete target date should we plan for instead of “shortly”?", "high", "deadline_and_time_constraints"),
    "flexible": ("What are the minimum/maximum acceptable limits for this “flexible” timeline or budget?", "medium", "deadline_and_time_constraints"),
    "around": ("Is the stated figure a fixed maximum limit or an approximate estimate that can change with scope?", "high", "budget_and_pricing"),
    "roughly": ("Is the stated figure a fixed maximum limit or a rough estimate that can change with scope?", "high", "budget_and_pricing"),
    "approximately": ("Is the stated figure a firm limit or an approximate estimate?", "high", "budget_and_pricing"),
    "about": ("Is the stated figure a firm limit or an approximate estimate?", "high", "budget_and_pricing"),
    "attractive": ("Could you share visual references for what “attractive” means to you?", "low", "design_requirements"),
    "eye catching": ("Could you share visual references for what “eye-catching” means to you?", "low", "design_requirements"),
    "easy to use": ("Which tasks must be easy to use, and who are the intended users?", "medium", "design_requirements"),
    "clean": ("What does “clean” mean for the layout — minimal, spacious, or something else?", "low", "design_requirements"),
    "elegant": ("Could you share visual references or typography preferences for an “elegant” design?", "low", "design_requirements"),
    "beautiful": ("Could you share examples or brand guidelines for the visual direction you consider “beautiful”?", "low", "design_requirements"),
    "latest": ("Which specific technologies, versions, or design trends do you mean by “latest”?", "low", "technical_constraints"),
    "cutting edge": ("Which specific technologies or capabilities do you expect for a “cutting-edge” solution?", "low", "technical_constraints"),
    "intuitive": ("Which users should find this intuitive, and what should they achieve without assistance?", "medium", "design_requirements"),
    "seamless": ("Which integrations or user flows must work seamlessly together?", "medium", "features_and_functionality"),
    "convenient": ("Which specific user steps should be simplified to feel “convenient”?", "low", "design_requirements"),
    "smooth": ("Are there specific animation, transition, or responsiveness targets for “smooth”?", "low", "design_requirements"),
    "accessible": ("Which accessibility standard should we target (for example: WCAG 2.1 AA)?", "medium", "technical_constraints"),
    "scalable": ("What growth do you expect (users, data, traffic), and by when?", "medium", "technical_constraints"),
    "all essential features": ("Could you list every feature you consider essential for the first release?", "high", "features_and_functionality"),
    "basic features": ("Which exact features should be included in the “basic” scope?", "medium", "features_and_functionality"),
    "standard features": ("Which exact features do you expect under “standard features”?", "medium", "features_and_functionality"),
    "everything required": ("Could you list the specific deliverables and features you expect to be included?", "high", "features_and_functionality"),
    "complete solution": ("Which modules are included in a “complete solution”, and what is out of scope?", "high", "features_and_functionality"),
    "full functionality": ("Could you list every workflow required for “full functionality”?", "high", "features_and_functionality"),
    "similar to": ("Which specific features or layouts from the referenced product should be included?", "medium", "features_and_functionality"),
    "like": ("Which specific features from that comparison should be included in scope?", "medium", "features_and_functionality"),
    "as needed": ("What approval process or boundaries should define items added “as needed”?", "medium", "other_deliverables"),
}

_CONFLICT_CATEGORY_MAP: dict[str, Category] = {
    "deadline": "deadline_and_time_constraints",
    "date": "deadline_and_time_constraints",
    "budget": "budget_and_pricing",
    "scope": "features_and_functionality",
    "responsibilities": "responsibilities",
}

_APPROX_VALUE_RE = re.compile(
    r"\b(?:around|roughly|approximately|about)\s+((?:[\u00a3\u20ac\u20b9$]|\bRs\.?)\s?\d[\d,]*(?:\.\d{1,2})?)",
    re.IGNORECASE,
)

_PRIORITY_ORDER = {"high": 0, "medium": 1, "low": 2}


class ChecklistUpdateError(ValueError):
    """Raised when a checklist update references unknown item ids."""


# --------------------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------------------

def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:60] or "item"


def _normalise_expression(expression: str) -> str:
    return re.sub(r"[\s\-]+", " ", expression.strip().lower())


def _vague_patterns(analysis: AnalysisResponse) -> list[tuple[re.Pattern[str], str, str]]:
    """Compile Phase 2 vague expressions for word-boundary matching inside
    individual requirement clauses. Returns (pattern, expression, reason)."""
    return [
        (re.compile(rf"\b{re.escape(item.expression)}\b", re.IGNORECASE), item.expression, item.reason)
        for item in analysis.vague_expressions
    ]


def _attribute_responsibility(clause: str) -> str | None:
    """Attribute a responsibility clause to "developer", "client" or None."""
    if _DEV_ACTION.search(clause):
        return "developer"
    if _CLIENT_ACTION.search(clause):
        return "client"

    dev = _DEV_SUBJECT.search(clause)
    client = _CLIENT_SUBJECT.search(clause)
    if dev and client:
        return "developer"  # requests are usually addressed to the developer
    if dev:
        return "developer"
    if client:
        return "client"
    return None


def _make_section(key: str, title: str, items: list[BriefItem]) -> BriefSection:
    """Build a section; anything without items reads “To be confirmed”."""
    if items:
        return BriefSection(
            key=key,
            title=title,
            status="confirmed",
            display="\n".join(f"• {item.text}" for item in items),
            items=items,
        )
    return BriefSection(
        key=key,
        title=title,
        status="to_be_confirmed",
        display="To be confirmed",
        items=[],
    )


# --------------------------------------------------------------------------------------
# 1. Classification
# --------------------------------------------------------------------------------------

def _requirement_conflict(
    requirement_text: str, requirement_evidence: str, analysis: AnalysisResponse
) -> str | None:
    """Return the conflict explanation if this requirement participates in an
    unresolved conflict."""
    req_lower = requirement_text.lower()
    for conflict in analysis.conflicts:
        if conflict.evidence_a == requirement_evidence and conflict.statement_a.lower() in req_lower:
            return conflict.explanation
        if conflict.evidence_b == requirement_evidence and conflict.statement_b.lower() in req_lower:
            return conflict.explanation
    return None


def classify(analysis: AnalysisResponse) -> list[ClassifiedRequirement]:
    """Classify every Phase 2 requirement as confirmed or unclear.

    A requirement is unclear when it participates in an unresolved conflict,
    contains vague wording, an ambiguity marker, or an unattributable
    responsibility. Everything else is confirmed — supported by exact
    evidence from the request.
    """
    vague_patterns = _vague_patterns(analysis)
    classified: list[ClassifiedRequirement] = []

    for index, requirement in enumerate(analysis.extracted_requirements, start=1):
        conflict_reason = _requirement_conflict(
            requirement.requirement, requirement.evidence, analysis
        )
        vague_hits = [
            expression
            for pattern, expression, _ in vague_patterns
            if pattern.search(requirement.requirement)
        ]
        ambiguity = _AMBIGUITY.search(requirement.requirement)

        if conflict_reason:
            classification = "unclear"
            reason = f"Involved in an unresolved conflict: {conflict_reason}"
        elif vague_hits:
            classification = "unclear"
            reason = "Contains vague wording: " + ", ".join(f"“{e}”" for e in vague_hits)
        elif ambiguity:
            classification = "unclear"
            reason = f"Contains ambiguous wording: “{ambiguity.group(0)}”"
        elif requirement.category == "responsibilities" and _attribute_responsibility(requirement.requirement) is None:
            classification = "unclear"
            reason = "Responsibility could not be attributed to the client or the developer."
        else:
            classification = "confirmed"
            reason = "Explicitly stated and supported by original evidence."

        classified.append(
            ClassifiedRequirement(
                id=f"req:{index}",
                classification=classification,
                category=requirement.category,
                categories=requirement.categories or [requirement.category],
                text=requirement.requirement,
                evidence=requirement.evidence,
                reason=reason,
            )
        )

    return classified


# --------------------------------------------------------------------------------------
# 2. Brief generation
# --------------------------------------------------------------------------------------

def _confirmed(classified: list[ClassifiedRequirement], category: Category) -> list[BriefItem]:
    return [
        BriefItem(text=item.text, evidence=item.evidence)
        for item in classified
        if category in (item.categories or [item.category])
        and item.classification == "confirmed"
    ]


def _objectives(analysis: AnalysisResponse) -> list[BriefItem]:
    """Objectives come only from explicit goal language in the request."""
    items: list[BriefItem] = []
    seen: set[str] = set()
    for sentence in split_sentences(analysis.original_request):
        for clause in split_clauses(sentence):
            if not _GOAL.search(clause):
                continue
            if clause.lower() in seen:
                continue
            seen.add(clause.lower())
            items.append(BriefItem(text=clause, evidence=sentence))
    return items


def generate_brief(
    analysis: AnalysisResponse, classified: list[ClassifiedRequirement]
) -> ProjectBrief:
    """Build the twelve-section project brief from classified requirements."""
    type_stated = analysis.project_overview.project_type is not None
    type_confirmed = type_stated and any(
        item.category == "project_type" and item.classification == "confirmed"
        for item in classified
    )

    # 1. Project overview — generated title, stated type and factual summary.
    overview_items: list[BriefItem] = []
    if analysis.project_overview.project_title:
        overview_items.append(
            BriefItem(
                text=f"Project title: {analysis.project_overview.project_title}",
                evidence=None,
            )
        )
    if type_confirmed:
        overview_items.append(
            BriefItem(
                text=f"Project type: {analysis.project_overview.project_type}",
                evidence=analysis.project_overview.project_type_evidence,
            )
        )
    if classified or type_stated:
        overview_items.append(BriefItem(text=analysis.project_overview.summary, evidence=None))

    # 3. Project scope contains pages/sections and explicitly named modules.
    # For legacy/simple requests
    # with no explicit pages, retain the established project-type scope line;
    # when pages exist, do not duplicate the type beside them.
    scope_items: list[BriefItem] = []
    confirmed_pages = _confirmed(classified, "pages_or_sections")
    if type_confirmed and not confirmed_pages:
        scope_items.append(
            BriefItem(
                text=f"Project type: {analysis.project_overview.project_type}",
                evidence=analysis.project_overview.project_type_evidence,
            )
        )
    scope_items.extend(confirmed_pages)
    scope_items.extend(
        BriefItem(text=item.text, evidence=item.evidence)
        for item in classified
        if item.category == "features_and_functionality"
        and item.classification == "confirmed"
        and re.search(r"\b(?:student|faculty|administrator)\s+module\b", item.text, re.I)
    )

    # 10/11. Responsibilities split by attributed subject.
    client_responsibilities = [
        BriefItem(text=item.text, evidence=item.evidence)
        for item in classified
        if (
            (
                "responsibilities" in (item.categories or [item.category])
                or item.category in {"responsibilities", "other_deliverables", "content_requirements"}
            )
            and item.classification == "confirmed"
        )
        and _attribute_responsibility(item.text) == "client"
    ]
    developer_responsibilities = [
        BriefItem(text=item.text, evidence=item.evidence)
        for item in classified
        if (
            (
                "responsibilities" in (item.categories or [item.category])
                or item.category in {"responsibilities", "other_deliverables", "content_requirements"}
            )
            and item.classification == "confirmed"
        )
        and _attribute_responsibility(item.text) == "developer"
    ]

    # 12. Unresolved information — every unclear item, uncovered vague wording,
    # unresolved conflict, potential dependency (labelled as unconfirmed), and
    # every missing category.
    unresolved_items: list[BriefItem] = [
        BriefItem(text=item.text, evidence=item.evidence)
        for item in classified
        if item.classification == "unclear"
    ]
    unresolved_items.extend(
        BriefItem(
            text=f"Vague wording: “{expression.expression}”",
            evidence=expression.evidence,
        )
        for expression in _uncovered_vague_expressions(analysis, classified)
    )
    unresolved_items.extend(
        BriefItem(
            text=f"Unresolved conflict: “{conflict.statement_a}” vs “{conflict.statement_b}” — {conflict.explanation}",
            evidence=conflict.evidence_a,
        )
        for conflict in analysis.conflicts
    )
    unresolved_items.extend(
        BriefItem(
            text=f"Potential dependency (to be confirmed): {dep.dependency}",
            evidence=dep.evidence,
        )
        for dep in analysis.dependencies
    )
    unresolved_items.extend(
        BriefItem(text=item.note, evidence=None)
        for item in analysis.unspecified_information
    )
    if not unresolved_items:
        unresolved_items = [BriefItem(text="No unresolved information.", evidence=None)]

    sections = [
        _make_section("overview", "Project overview", overview_items),
        _make_section("objectives", "Project objectives", _objectives(analysis)),
        _make_section("scope", "Project scope", scope_items),
        _make_section("features", "Confirmed features and functionality", _confirmed(classified, "features_and_functionality")),
        _make_section("deliverables", "Deliverables", _confirmed(classified, "other_deliverables")),
        _make_section("design", "Design requirements", _confirmed(classified, "design_requirements")),
        _make_section("technical", "Technical requirements", _confirmed(classified, "technical_constraints")),
        _make_section("budget", "Budget", _confirmed(classified, "budget_and_pricing")),
        _make_section("timeline", "Timeline", _confirmed(classified, "deadline_and_time_constraints")),
        _make_section("client_responsibilities", "Client responsibilities", client_responsibilities),
        _make_section("developer_responsibilities", "Developer responsibilities", developer_responsibilities),
        _make_section("unresolved", "Unresolved information", unresolved_items),
    ]

    return ProjectBrief(sections=sections)


# --------------------------------------------------------------------------------------
# 3. Clarification questions
# --------------------------------------------------------------------------------------

def generate_questions(
    analysis: AnalysisResponse, classified: list[ClassifiedRequirement]
) -> list[ClarificationQuestion]:
    """Generate deduplicated, context-aware, priority-sorted questions from
    conflicts, missing information, vague/approximate expressions, potential
    dependencies, and other unclear items. Question ids are stable."""
    questions: list[ClarificationQuestion] = []
    seen_ids: set[str] = set()
    seen_texts: set[str] = set()

    def add_question(q: ClarificationQuestion) -> None:
        norm_text = re.sub(r"\W+", " ", q.question.lower()).strip()
        if q.id in seen_ids or norm_text in seen_texts:
            return
        seen_ids.add(q.id)
        seen_texts.add(norm_text)
        questions.append(q)

    # 1. Unresolved conflicts (highest impact — always asked first).
    for conflict in analysis.conflicts:
        add_question(
            ClarificationQuestion(
                id=conflict.id,
                priority=conflict.priority,
                source="unclear",
                category=_CONFLICT_CATEGORY_MAP.get(conflict.category, "features_and_functionality"),
                question=conflict.resolution_question,
                basis=f"Unresolved conflict: {conflict.explanation}",
                evidence=conflict.evidence_a,
            )
        )

    # 2. Missing information → one question per absent category.
    for item in analysis.unspecified_information:
        add_question(
            ClarificationQuestion(
                id=f"missing:{item.category}",
                priority=_MISSING_PRIORITY[item.category],
                source="missing",
                category=item.category,
                question=_MISSING_QUESTIONS[item.category],
                basis=item.note,
                evidence=None,
            )
        )

    # 3. Vague expressions & approximate qualifiers → context-aware questions.
    seen_expressions: set[str] = set()
    for expression_item in analysis.vague_expressions:
        key = _normalise_expression(expression_item.expression)
        if key in seen_expressions:
            continue
        seen_expressions.add(key)
        question_text, priority, default_category = _VAGUE_QUESTIONS.get(
            key,
            (
                f"Could you clarify what “{expression_item.expression}” means for this project?",
                "medium",
                "design_requirements",
            ),
        )
        # Context-aware override for approximate currency figures
        # (e.g. "budget is around ₹50,000").
        if key in {"around", "roughly", "approximately", "about"}:
            approx_match = _APPROX_VALUE_RE.search(expression_item.evidence)
            if approx_match:
                amount = approx_match.group(1)
                question_text = (
                    f"Is {amount} a fixed maximum budget or an approximate estimate "
                    "that can change depending on the final scope?"
                )
        add_question(
            ClarificationQuestion(
                id=f"vague:{_slug(expression_item.expression)}",
                priority=priority,
                source="unclear",
                category=_category_for_expression(expression_item.expression, classified)
                or default_category,
                question=question_text,
                basis=expression_item.reason,
                evidence=expression_item.evidence,
            )
        )

    # Device coverage is explicit, not vague accessibility. A standards
    # question remains a separate, low-priority option only when no standard
    # such as WCAG was stated.
    device_requirement = next(
        (
            item for item in classified
            if re.search(r"\b(?:desktop|tablet|mobile|phone|device)s?\b", item.text, re.I)
            and not re.search(r"\b(?:wcag|accessibility\s+standard)\b", item.text, re.I)
        ),
        None,
    )
    if device_requirement:
        add_question(
            ClarificationQuestion(
                id="optional:accessibility-standard",
                priority="low",
                source="unclear",
                category="technical_constraints",
                question=(
                    "Should we target a specific accessibility standard, such as WCAG 2.1 AA, "
                    "in addition to the stated desktop, tablet and mobile support?"
                ),
                basis="Device compatibility is explicit; the accessibility standard was not stated.",
                evidence=device_requirement.evidence,
            )
        )

    # 4. Potential dependencies — keep the stable primary IDs used by older
    # clients, but combine related payment/auth decisions into one question
    # rather than asking five near-identical questions.
    grouped_dependencies: list[tuple[str, list]] = []
    payment_ids = {
        "dep:payment-gateway", "dep:https-payment", "dep:refund-policy",
        "dep:tax-shipping", "dep:payment-failure",
    }
    auth_ids = {"dep:password-recovery", "dep:session-security", "dep:account-privacy"}
    consumed: set[str] = set()
    for dep in analysis.dependencies:
        if dep.priority == "low" or dep.id in consumed:
            continue
        if dep.id in payment_ids:
            group = [item for item in analysis.dependencies if item.id in payment_ids and item.priority != "low"]
            grouped_dependencies.append(("dep:payment-gateway", group))
            consumed.update(item.id for item in group)
        elif dep.id in auth_ids:
            group = [item for item in analysis.dependencies if item.id in auth_ids and item.priority != "low"]
            grouped_dependencies.append(("dep:password-recovery", group))
            consumed.update(item.id for item in group)
        else:
            grouped_dependencies.append((dep.id, [dep]))
            consumed.add(dep.id)

    for question_id, group in grouped_dependencies:
        primary = group[0]
        if len(group) == 1:
            question_text = (
                f"Since “{primary.trigger}” was mentioned, how should we handle "
                f"{primary.dependency.lower()}?"
            )
            basis = f"Potential dependency (to be confirmed): {primary.reason}"
        else:
            labels = ", ".join(item.dependency.lower() for item in group)
            question_text = (
                f"Since “{primary.trigger}” was mentioned, which payment/account "
                f"decisions should we confirm: {labels}?"
            )
            basis = "Potential dependencies (to be confirmed): " + " ".join(
                item.reason for item in group
            )
        add_question(
            ClarificationQuestion(
                id=question_id,
                priority=max((item.priority for item in group), key=lambda value: _PRIORITY_ORDER[value]),
                source="unclear",
                category=primary.category,
                question=question_text,
                basis=basis,
                evidence=primary.evidence,
            )
        )

    # 5. Other unclear requirements (ambiguous wording or unattributable
    # responsibilities). Requirements containing vague wording or already
    # covered by a conflict are not asked twice.
    for item in classified:
        if item.classification != "unclear":
            continue
        if _find_vague_expression(item.text, analysis):
            continue
        if item.reason.startswith("Involved in an unresolved conflict"):
            continue

        if item.reason.startswith("Responsibility"):
            question_text = (
                f"Who is responsible for “{item.text}” "
                "(please confirm whether this is the client’s or the developer’s responsibility)?"
            )
        else:
            question_text = (
                "Could you confirm the intended meaning of this requirement: "
                f"“{item.text}”? It contains wording that is open to interpretation."
            )
        add_question(
            ClarificationQuestion(
                id=f"unclear:{item.id}",
                priority="medium",
                source="unclear",
                category=item.category,
                question=question_text,
                basis=item.reason,
                evidence=item.evidence,
            )
        )

    def sort_key(q: ClarificationQuestion) -> tuple[int, int, str]:
        if q.id.startswith("conflict:"):
            group_rank = 0
        elif q.source == "missing":
            group_rank = 1
        elif q.id.startswith("dep:"):
            group_rank = 3
        else:
            group_rank = 2
        return (_PRIORITY_ORDER[q.priority], group_rank, q.id)

    questions.sort(key=sort_key)
    return questions


def _find_vague_expression(text: str, analysis: AnalysisResponse) -> str | None:
    """Return the Phase 2 vague expression that appears in `text`, if any."""
    for item in analysis.vague_expressions:
        if re.search(rf"\b{re.escape(item.expression)}\b", text, re.IGNORECASE):
            return item.expression
    return None


def _category_for_expression(
    expression: str, classified: list[ClassifiedRequirement]
) -> Category | None:
    """The category of the first requirement containing the expression —
    used to label questions and checklist rows with their real context."""
    pattern = re.compile(rf"\b{re.escape(expression)}\b", re.IGNORECASE)
    for item in classified:
        if pattern.search(item.text):
            return item.category
    return None


def _uncovered_vague_expressions(
    analysis: AnalysisResponse, classified: list[ClassifiedRequirement]
) -> list[VagueExpression]:
    """Vague expressions that do not appear inside any unclear requirement
    (e.g. “user-friendly” in a clause the pattern engine never extracted).
    They are still unclear information and must stay visible."""
    unclear_texts = [item.text for item in classified if item.classification == "unclear"]
    return [
        expression
        for expression in analysis.vague_expressions
        if not any(
            re.search(rf"\b{re.escape(expression.expression)}\b", text, re.IGNORECASE)
            for text in unclear_texts
        )
    ]


# --------------------------------------------------------------------------------------
# 4. Checklist
# --------------------------------------------------------------------------------------

def build_checklist(
    analysis: AnalysisResponse, classified: list[ClassifiedRequirement]
) -> list[ChecklistItem]:
    """Checklist in spec order: confirmed, then unclear, then missing."""
    items = [
        ChecklistItem(
            id=item.id,
            classification=item.classification,
            category=item.category,
            text=item.text,
            evidence=item.evidence,
            reason=item.reason,
        )
        for item in classified
        if item.classification in ("confirmed", "unclear")
    ]
    # Vague wording that never became an extracted requirement is still
    # unclear information requiring client confirmation.
    items.extend(
        ChecklistItem(
            id=f"vague:{_slug(expression.expression)}",
            classification="unclear",
            category=_category_for_expression(expression.expression, classified)
            or "design_requirements",
            text=f"Vague wording: “{expression.expression}”",
            evidence=expression.evidence,
            reason=expression.reason,
        )
        for expression in _uncovered_vague_expressions(analysis, classified)
    )
    items.extend(
        ChecklistItem(
            id=f"missing:{gap.category}",
            classification="missing",
            category=gap.category,
            text=gap.note,
            evidence=None,
            reason="Not stated in the original request.",
        )
        for gap in analysis.unspecified_information
    )
    return items


def apply_updates(
    checklist: list[ChecklistItem], updates: list[ChecklistUpdate]
) -> list[ChecklistItem]:
    """Apply status changes. Only `status` is ever mutated — text, evidence
    and reason come from the server's own regeneration of the checklist."""
    known_ids = {item.id for item in checklist}
    unknown = sorted({update.id for update in updates if update.id not in known_ids})
    if unknown:
        raise ChecklistUpdateError(
            f"Unknown checklist item id(s): {', '.join(unknown)}."
        )

    status_by_id = {update.id: update.status for update in updates}
    return [
        item.model_copy(update={"status": status_by_id.get(item.id, item.status)})
        for item in checklist
    ]


# --------------------------------------------------------------------------------------
# Workspace
# --------------------------------------------------------------------------------------

def build_workspace(analysis: AnalysisResponse) -> BriefWorkspaceResponse:
    """Run the full Phase 3 pipeline from a Phase 2 analysis result."""
    classified = classify(analysis)
    return BriefWorkspaceResponse(
        analysis=analysis,
        brief=generate_brief(analysis, classified),
        questions=generate_questions(analysis, classified),
        checklist=build_checklist(analysis, classified),
    )
