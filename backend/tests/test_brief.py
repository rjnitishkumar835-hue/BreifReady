"""Tests for the Phase 3 brief generator and clarification engine.

Run from the backend/ directory:
    python -m pytest

Covers: classification, "vague never confirmed", "To be confirmed" display,
evidence preservation, question generation/prioritisation/deduplication,
checklist status updates, invalid input, and Phase 1/2 regression (the full
suite runs together).
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

BRIEF_URL = "/api/brief"
CHECKLIST_URL = "/api/checklist"

# No vague or ambiguous wording — everything stated should be confirmed.
CONFIRMED_MSG = (
    "We need a website for our bakery with a home page and a contact form. "
    "Budget is $2000. The deadline is 30 June 2026. "
    "You handle hosting; we will provide the photos."
)

# Three vague expressions: modern (design), affordable (budget wording), ASAP (deadline).
VAGUE_MSG = "Make a modern and affordable website, ASAP please."

# Minimal request: only the project type is stated.
SPARSE_MSG = "We need a website."

# Explicit goal language for the objectives section.
GOAL_MSG = "The goal is to increase online orders for our shop."

# The same vague word used twice — must produce exactly one question.
DUPLICATE_VAGUE_MSG = "Make it modern, with a modern layout. Keep the layout simple."

PRIORITY_ORDER = {"high": 0, "medium": 1, "low": 2}


def post_brief(message: str) -> tuple[int, dict]:
    response = client.post(BRIEF_URL, json={"message": message})
    return response.status_code, response.json()


def section(body: dict, key: str) -> dict:
    return next(section for section in body["brief"]["sections"] if section["key"] == key)


def test_brief_contains_the_twelve_required_sections_in_order():
    status, body = post_brief(CONFIRMED_MSG)

    assert status == 200
    keys = [section["key"] for section in body["brief"]["sections"]]
    assert keys == [
        "overview",
        "objectives",
        "scope",
        "features",
        "deliverables",
        "design",
        "technical",
        "budget",
        "timeline",
        "client_responsibilities",
        "developer_responsibilities",
        "unresolved",
    ]


def test_workspace_reuses_the_phase2_analysis():
    status, body = post_brief(CONFIRMED_MSG)

    assert status == 200
    analysis = body["analysis"]
    assert analysis["original_request"] == CONFIRMED_MSG
    assert analysis["processing_status"]["status"] == "completed"
    assert set(analysis.keys()) == {
        "original_request",
        "project_overview",
        "extracted_requirements",
        "vague_expressions",
        "unspecified_information",
        "processing_status",
        "dependencies",
        "conflicts",
        "coverage",
    }


def test_confirmed_classification_requires_evidence_from_the_request():
    status, body = post_brief(CONFIRMED_MSG)

    assert status == 200
    confirmed = [item for item in body["checklist"] if item["classification"] == "confirmed"]
    assert confirmed, "stated requirements should be confirmed"

    for item in confirmed:
        assert item["evidence"], "confirmed items must carry evidence"
        assert item["evidence"] in CONFIRMED_MSG
        assert item["text"] in CONFIRMED_MSG
        assert item["reason"] == "Explicitly stated and supported by original evidence."


def test_vague_requirements_are_never_classified_as_confirmed():
    status, body = post_brief(VAGUE_MSG)

    assert status == 200
    confirmed_texts = " ".join(
        item["text"].lower() for item in body["checklist"] if item["classification"] == "confirmed"
    )
    for term in ("modern", "affordable", "asap"):
        assert term not in confirmed_texts, f"“{term}” must not appear in confirmed text"

    vague_categories = {
        item["category"]
        for item in body["checklist"]
        if item["classification"] == "unclear"
    }
    assert {"project_type", "design_requirements", "deadline_and_time_constraints"} <= vague_categories

    # A requirement containing vague wording must never be confirmed.
    for item in body["checklist"]:
        if item["classification"] == "confirmed":
            assert "modern" not in item["text"].lower()
            assert "affordable" not in item["text"].lower()


def test_vague_driven_sections_show_to_be_confirmed():
    status, body = post_brief(VAGUE_MSG)

    assert status == 200
    for key in ("design", "budget", "timeline", "scope", "features"):
        sec = section(body, key)
        assert sec["status"] == "to_be_confirmed", f"{key} should not be confirmed"
        assert sec["display"] == "To be confirmed"
        assert sec["items"] == []


def test_missing_information_is_displayed_as_to_be_confirmed():
    status, body = post_brief(SPARSE_MSG)

    assert status == 200
    for key in ("budget", "timeline", "design", "deliverables", "technical",
                "client_responsibilities", "developer_responsibilities", "objectives"):
        sec = section(body, key)
        assert sec["status"] == "to_be_confirmed", f"{key} should be unavailable"
        assert sec["display"] == "To be confirmed"
        assert sec["items"] == []

    # Stated information still appears.
    assert section(body, "overview")["status"] == "confirmed"
    assert section(body, "scope")["status"] == "confirmed"


def test_objectives_require_explicit_goal_language():
    status, body = post_brief(GOAL_MSG)
    assert status == 200
    objectives = section(body, "objectives")
    assert objectives["status"] == "confirmed"
    assert "goal" in objectives["items"][0]["text"].lower()
    assert objectives["items"][0]["evidence"] in GOAL_MSG

    # No goal language → "To be confirmed".
    status, body = post_brief(CONFIRMED_MSG)
    assert section(body, "objectives")["display"] == "To be confirmed"


def test_responsibilities_are_split_between_client_and_developer():
    status, body = post_brief(CONFIRMED_MSG)

    assert status == 200
    client_text = section(body, "client_responsibilities")["display"]
    developer_text = section(body, "developer_responsibilities")["display"]
    assert "photos" in client_text
    assert "hosting" in developer_text
    assert "hosting" not in client_text


def test_evidence_is_preserved_throughout_the_workflow():
    for message in (CONFIRMED_MSG, VAGUE_MSG, SPARSE_MSG):
        status, body = post_brief(message)
        assert status == 200

        for sec in body["brief"]["sections"]:
            for item in sec["items"]:
                if item["evidence"] is not None:
                    assert item["evidence"] in message, f"brief evidence not in input: {item}"

        for item in body["checklist"]:
            if item["evidence"] is not None:
                assert item["evidence"] in message, f"checklist evidence not in input: {item}"

        for question in body["questions"]:
            if question["evidence"] is not None:
                assert question["evidence"] in message, f"question evidence not in input: {question}"

        # Missing information always shows evidence as unavailable.
        for item in body["checklist"]:
            if item["classification"] == "missing":
                assert item["evidence"] is None


def test_questions_are_generated_for_missing_and_unclear_information():
    status, body = post_brief(VAGUE_MSG)

    assert status == 200
    ids = [question["id"] for question in body["questions"]]
    assert "missing:budget_and_pricing" in ids
    assert "vague:modern" in ids
    assert "vague:asap" in ids
    assert "vague:affordable" in ids

    for question in body["questions"]:
        assert question["question"].strip().endswith("?"), "questions should be answerable"
        assert question["basis"], "every question explains why it is asked"


def test_questions_are_prioritised_by_impact():
    status, body = post_brief(VAGUE_MSG)

    assert status == 200
    priorities = [question["priority"] for question in body["questions"]]
    assert priorities == sorted(priorities, key=PRIORITY_ORDER.__getitem__)

    by_id = {question["id"]: question for question in body["questions"]}
    assert by_id["missing:budget_and_pricing"]["priority"] == "high"   # budget impact
    assert by_id["vague:asap"]["priority"] == "high"                   # timeline impact
    assert by_id["vague:modern"]["priority"] == "low"                 # design wording only
    assert by_id["vague:affordable"]["priority"] == "high"            # budget wording

    # Missing design information is low priority compared with budget.
    status, body = post_brief(SPARSE_MSG)
    assert status == 200
    by_id = {question["id"]: question for question in body["questions"]}
    assert by_id["missing:design_requirements"]["priority"] == "low"
    assert by_id["missing:budget_and_pricing"]["priority"] == "high"


def test_duplicate_questions_are_prevented():
    status, body = post_brief(DUPLICATE_VAGUE_MSG)

    assert status == 200
    ids = [question["id"] for question in body["questions"]]
    assert len(ids) == len(set(ids)), "question ids must be unique"
    assert ids.count("vague:modern") == 1, "“modern” used twice must yield one question"
    assert "vague:simple" in ids


def test_vague_wording_without_an_extracted_requirement_is_still_covered():
    """“It should be simple and user-friendly” is flagged by the Phase 2
    vague detector but may not be extracted as a requirement. It is still
    unclear information: it must reach the questions, the checklist and the
    unresolved section — and it must never be confirmed."""
    message = (
        "Hi team, we need a modern e-commerce website with product pages, "
        "a shopping cart and online payment. It should be simple and user-friendly. "
        "We need it ASAP but the real deadline is 30 June 2026. Budget is $5000. "
        "We will provide the product photos; you handle hosting and deployment."
    )
    status, body = post_brief(message)
    assert status == 200

    ids = [question["id"] for question in body["questions"]]
    assert "vague:simple" in ids
    assert "vague:user-friendly" in ids

    vague_rows = [
        item for item in body["checklist"]
        if item["classification"] == "unclear" and item["id"].startswith("vague:")
    ]
    assert any("simple" in item["text"] for item in vague_rows)
    for row in vague_rows:
        assert row["evidence"] in message
        assert row["classification"] != "confirmed"

    unresolved = section(body, "unresolved")
    unresolved_text = " ".join(item["text"] for item in unresolved["items"])
    assert "simple" in unresolved_text or "user-friendly" in unresolved_text

    # Every question is still deduplicated and answerable.
    assert len(ids) == len(set(ids))
    for question in body["questions"]:
        assert question["question"].strip().endswith("?")


def test_checklist_order_follows_confirmed_then_unclear_then_missing():
    status, body = post_brief(VAGUE_MSG)

    assert status == 200
    order = {"confirmed": 0, "unclear": 1, "missing": 2}
    sequence = [order[item["classification"]] for item in body["checklist"]]
    assert sequence == sorted(sequence)


def test_checklist_status_update_changes_status_only():
    status, body = post_brief(CONFIRMED_MSG)
    assert status == 200
    target = body["checklist"][0]

    response = client.post(
        CHECKLIST_URL,
        json={
            "message": CONFIRMED_MSG,
            "updates": [{"id": target["id"], "status": "reviewed"}],
        },
    )
    assert response.status_code == 200
    updated = next(item for item in response.json()["checklist"] if item["id"] == target["id"])

    assert updated["status"] == "reviewed"
    # Evidence, text and reason are untouched by the status change.
    assert updated["evidence"] == target["evidence"]
    assert updated["text"] == target["text"]
    assert updated["reason"] == target["reason"]
    # Everything else stays pending.
    for item in response.json()["checklist"]:
        if item["id"] != target["id"]:
            assert item["status"] == "pending"


def test_checklist_update_accepts_completed_and_pending():
    status, body = post_brief(CONFIRMED_MSG)
    assert status == 200
    first, second = body["checklist"][0]["id"], body["checklist"][1]["id"]

    response = client.post(
        CHECKLIST_URL,
        json={
            "message": CONFIRMED_MSG,
            "updates": [
                {"id": first, "status": "completed"},
                {"id": second, "status": "pending"},
            ],
        },
    )
    assert response.status_code == 200
    statuses = {item["id"]: item["status"] for item in response.json()["checklist"]}
    assert statuses[first] == "completed"
    assert statuses[second] == "pending"


def test_checklist_update_with_unknown_id_is_rejected():
    response = client.post(
        CHECKLIST_URL,
        json={"message": CONFIRMED_MSG, "updates": [{"id": "nope:99", "status": "reviewed"}]},
    )
    assert response.status_code == 422
    assert "nope:99" in response.json()["detail"]


def test_checklist_update_with_invalid_status_is_rejected():
    response = client.post(
        CHECKLIST_URL,
        json={"message": CONFIRMED_MSG, "updates": [{"id": "req:1", "status": "done"}]},
    )
    assert response.status_code == 422
    body = response.json()
    assert body["status"] == "error"
    assert body["errors"][0]["field"] == "updates.0.status"


def test_checklist_update_with_empty_updates_returns_unchanged_checklist():
    status, body = post_brief(CONFIRMED_MSG)
    assert status == 200

    response = client.post(CHECKLIST_URL, json={"message": CONFIRMED_MSG, "updates": []})
    assert response.status_code == 200
    assert response.json()["checklist"] == body["checklist"]


def test_brief_endpoint_rejects_empty_and_whitespace_messages():
    for message in ("", "   \n\t "):
        response = client.post(BRIEF_URL, json={"message": message})
        assert response.status_code == 422
        body = response.json()
        assert body["status"] == "error"
        assert body["errors"][0]["field"] == "message"


def test_brief_endpoint_rejects_missing_and_oversized_messages():
    assert client.post(BRIEF_URL, json={}).status_code == 422
    assert client.post(BRIEF_URL, json={"message": "a" * 8001}).status_code == 422
    assert client.post(CHECKLIST_URL, json={"message": ""}).status_code == 422


def test_unresolved_section_lists_gaps_or_reports_none():
    status, body = post_brief(VAGUE_MSG)
    assert status == 200
    unresolved = section(body, "unresolved")
    assert unresolved["status"] == "confirmed"
    assert len(unresolved["items"]) >= 4, "unclear + missing items belong in unresolved"

    # Fully-stated request with no gaps reports "No unresolved information."
    fully_stated = (
        "We need a website with 5 pages and a search feature. "
        "The design uses our brand colours. "
        "The deadline is 30 June 2026 and the budget is $2000. "
        "We will provide the photos and text. "
        "You handle hosting and must work on mobile. "
        "Deliverables include documentation."
    )
    status, body = post_brief(fully_stated)
    assert status == 200
    unresolved = section(body, "unresolved")
    texts = [item["text"] for item in unresolved["items"]]
    assert texts == ["No unresolved information."]


def test_approximate_budget_is_not_confirmed_and_gets_specific_question():
    msg = "Create a website with a budget around ₹50,000."
    status, body = post_brief(msg)
    assert status == 200

    # Budget around ₹50,000 must NOT be in the confirmed budget brief section.
    budget_sec = section(body, "budget")
    assert budget_sec["status"] == "to_be_confirmed"
    assert budget_sec["display"] == "To be confirmed"

    # Question references the exact stated figure ₹50,000.
    vague_around = next(q for q in body["questions"] if q["id"] == "vague:around")
    assert vague_around["priority"] == "high"
    assert "₹50,000" in vague_around["question"]
    assert vague_around["evidence"] in msg


def test_conflicts_reclassify_requirements_and_surface_in_questions_and_unresolved():
    msg = (
        "The client will provide all content. "
        "The developer must prepare all website content."
    )
    status, body = post_brief(msg)
    assert status == 200

    # Conflicting responsibility requirements must NOT be unconditionally confirmed.
    resp_rows = [item for item in body["checklist"] if item["category"] == "responsibilities"]
    assert resp_rows
    for row in resp_rows:
        assert row["classification"] == "unclear"
        assert "conflict" in row["reason"].lower()

    # High-priority conflict question must appear first.
    assert body["questions"][0]["id"] == "conflict:content-responsibility"
    assert body["questions"][0]["priority"] == "high"
    assert body["questions"][0]["evidence"] in msg

    # Unresolved section surfaces the conflict explicitly.
    unresolved_texts = " ".join(item["text"] for item in section(body, "unresolved")["items"])
    assert "Unresolved conflict:" in unresolved_texts


def test_dependencies_stay_unconfirmed_and_generate_context_questions():
    msg = "Develop an e-commerce website with online payments and user login."
    status, body = post_brief(msg)
    assert status == 200

    # Dependencies must NEVER appear in confirmed feature items.
    confirmed_features = " ".join(
        item["text"].lower() for item in section(body, "features")["items"]
    )
    assert "password recovery" not in confirmed_features
    assert "refund" not in confirmed_features

    # Dependencies appear in unresolved section labelled as to be confirmed.
    unresolved_texts = " ".join(item["text"] for item in section(body, "unresolved")["items"])
    assert "Potential dependency (to be confirmed):" in unresolved_texts

    # High/medium dependency questions are generated and deduplicated.
    q_ids = [q["id"] for q in body["questions"]]
    assert len(q_ids) == len(set(q_ids))
    assert "dep:payment-gateway" in q_ids
    assert "dep:password-recovery" in q_ids

    # Evidence invariant holds across every dependency and conflict.
    for dep in body["analysis"]["dependencies"]:
        assert dep["evidence"] in msg
    for conflict in body["analysis"]["conflicts"]:
        assert conflict["evidence_a"] in msg
        assert conflict["evidence_b"] in msg
