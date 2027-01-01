"""Tests for the Phase 2 request-analysis endpoint.

Run from the backend/ directory:
    python -m pytest

Evidence rule under test: every extracted phrase must appear verbatim in the
original input — no fabricated quotations.
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

ANALYSE_URL = "/api/analyse"

NORMAL_REQUEST = (
    "Hi, we need a website for our bakery with a home page, a gallery page and a contact form. "
    "It should have user login and online payment. "
    "We need it done by 15 March 2026. Budget is $2500. "
    "You handle the hosting, we will provide the photos and text."
)

MULTI_REQUIREMENT_REQUEST = (
    "We want an e-commerce website with product pages, a shopping cart and online payment. "
    "Add user login, product search and a wishlist. "
    "The site must work on mobile and be GDPR compliant. "
    "We will provide the product photos; you handle hosting and deployment. "
    "Deadline is 30 June 2026 and the budget is $5000."
)

VAGUE_REQUEST = "Make it modern, simple and user-friendly, ASAP please."

CONTRADICTORY_REQUEST = "We need it ASAP but there is no fixed deadline; keep it simple yet powerful."


def post(payload: dict) -> dict:
    response = client.post(ANALYSE_URL, json=payload)
    return response.status_code, response.json()


def test_normal_request_extracts_stated_requirements():
    status, body = post({"message": NORMAL_REQUEST})

    assert status == 200
    assert body["original_request"] == NORMAL_REQUEST
    assert body["processing_status"]["status"] == "completed"

    categories = {item["category"] for item in body["extracted_requirements"]}
    expected = {
        "project_type",
        "pages_or_sections",
        "features_and_functionality",
        "deadline_and_time_constraints",
        "budget_and_pricing",
        "content_requirements",
        "responsibilities",
    }
    assert expected.issubset(categories)

    # Budget and deadline must reflect the exact stated values.
    budget = [i for i in body["extracted_requirements"] if i["category"] == "budget_and_pricing"]
    assert any("$2500" in i["requirement"] for i in budget)

    # Overview reports the normalised type with its evidence.
    assert body["project_overview"]["project_type"] == "Website"
    assert body["project_overview"]["project_type_evidence"] in NORMAL_REQUEST


def test_empty_input_is_rejected_with_meaningful_error():
    status, body = post({"message": ""})

    assert status == 422
    assert body["status"] == "error"
    assert body["errors"][0]["field"] == "message"
    assert "empty" in body["errors"][0]["message"].lower()


def test_whitespace_only_input_is_rejected():
    status, body = post({"message": "   \n\t  "})

    assert status == 422
    assert body["status"] == "error"
    assert "whitespace" in body["errors"][0]["message"].lower()


def test_request_length_limit_is_enforced():
    status, body = post({"message": "a" * 8001})

    assert status == 422
    assert "8000" in body["errors"][0]["message"]


def test_missing_message_field_is_rejected():
    status, body = post({})

    assert status == 422
    assert body["errors"][0]["field"] == "message"


def test_vague_project_description_flags_expressions_with_reasons():
    status, body = post({"message": VAGUE_REQUEST})

    assert status == 200
    expressions = {item["expression"].lower() for item in body["vague_expressions"]}
    assert {"modern", "simple", "user-friendly", "asap"}.issubset(expressions)

    for item in body["vague_expressions"]:
        assert item["reason"], "every vague expression must explain why clarification is needed"
        assert item["evidence"] in VAGUE_REQUEST

    # The vague wording is also visible as an extracted requirement where it
    # matches a category (e.g. "modern" as a design requirement).
    categories = {i["category"] for i in body["extracted_requirements"]}
    assert "design_requirements" in categories
    assert "deadline_and_time_constraints" in categories  # "ASAP"


def test_multiple_requirements_are_all_extracted():
    status, body = post({"message": MULTI_REQUIREMENT_REQUEST})

    assert status == 200
    assert body["processing_status"]["requirements_extracted"] >= 6

    categories = {item["category"] for item in body["extracted_requirements"]}
    assert {
        "project_type",
        "features_and_functionality",
        "technical_constraints",
        "deadline_and_time_constraints",
        "budget_and_pricing",
        "responsibilities",
    }.issubset(categories)


def test_missing_information_is_reported_without_invented_evidence():
    status, body = post({"message": "We need a website."})

    assert status == 200
    unspecified = {item["category"]: item for item in body["unspecified_information"]}
    assert "budget_and_pricing" in unspecified
    assert "deadline_and_time_constraints" in unspecified

    for item in unspecified.values():
        assert item["note"]
        assert item["evidence"] is None, "absent information must show evidence as unavailable"

    # Nothing stated → nothing invented.
    assert body["project_overview"]["project_type"] == "Website"
    assert body["project_overview"]["project_type_evidence"] in "We need a website."


def test_contradictory_and_ambiguous_wording_still_produces_a_valid_analysis():
    status, body = post({"message": CONTRADICTORY_REQUEST})

    assert status == 200
    assert body["processing_status"]["status"] == "completed"

    # Both sides of the contradiction are captured with their original wording.
    requirements = body["extracted_requirements"]
    deadline_evidence = " ".join(
        i["requirement"] for i in requirements if i["category"] == "deadline_and_time_constraints"
    ).lower()
    assert "asap" in deadline_evidence
    assert "deadline" in deadline_evidence

    vague = {item["expression"].lower() for item in body["vague_expressions"]}
    assert {"asap", "simple"}.issubset(vague)


def test_evidence_phrases_are_exact_substrings_of_the_input():
    """The core evidence-preservation guarantee, checked across message types."""
    for message in (
        NORMAL_REQUEST,
        MULTI_REQUIREMENT_REQUEST,
        VAGUE_REQUEST,
        CONTRADICTORY_REQUEST,
        "We need a website.",
    ):
        status, body = post({"message": message})
        assert status == 200

        for item in body["extracted_requirements"]:
            assert item["requirement"] in message, f"requirement not found in input: {item}"
            assert item["evidence"] in message, f"evidence not found in input: {item}"

        for item in body["vague_expressions"]:
            assert item["expression"] in message, f"expression not found in input: {item}"
            assert item["evidence"] in message, f"evidence not found in input: {item}"

        for item in body["unspecified_information"]:
            assert item["evidence"] is None


def test_response_schema_shape_is_stable():
    status, body = post({"message": NORMAL_REQUEST})

    assert status == 200
    assert set(body.keys()) == {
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
    assert set(body["processing_status"].keys()) == {
        "status",
        "requirements_extracted",
        "vague_expressions_found",
        "unspecified_categories",
        "warnings",
    }
    assert body["coverage"]["status"] in {"complete", "review_required"}


def test_segmentation_preserves_dates_decimals_urls_and_abbreviations():
    from app.services.analysis_service import split_sentences

    message = (
        "Dr. Rao requested a site like example.com with Next.js v1.2. "
        "Target launch is 12.05.2026, e.g. with 2.5% discount and budget ₹50,000.50. "
        "Please include login, checkout and search."
    )
    sentences = split_sentences(message)
    assert len(sentences) == 3
    assert "Dr. Rao" in sentences[0]
    assert "example.com" in sentences[0]
    assert "Next.js v1.2" in sentences[0]
    assert "12.05.2026" in sentences[1]
    assert "2.5%" in sentences[1]
    assert "₹50,000.50" in sentences[1]
    for s in sentences:
        assert s in message


def test_expanded_vague_detection_is_context_sensitive():
    # "about page" is NOT an approximate qualifier; "fast" with measurable target is NOT vague.
    clean_msg = "Build an about page using React. The site must load within 2 seconds and stay fast."
    status, body = post({"message": clean_msg})
    assert status == 200
    vague_terms = {item["expression"].lower() for item in body["vague_expressions"]}
    assert "about" not in vague_terms
    assert "fast" not in vague_terms

    # Approximate currency & quality terms ARE flagged with exact evidence.
    approx_msg = "We want a robust, seamless website with budget around ₹50,000 and full functionality."
    status, body = post({"message": approx_msg})
    assert status == 200
    vague_terms = {item["expression"].lower() for item in body["vague_expressions"]}
    assert {"robust", "seamless", "around", "full functionality"} <= vague_terms
    for item in body["vague_expressions"]:
        assert item["evidence"] in approx_msg


def test_dependency_detection_across_domains_with_no_duplicates():
    message = (
        "Build an e-commerce online store with checkout, Stripe payment gateway, "
        "user login, appointment booking, multilingual support and GDPR compliance."
    )
    status, body = post({"message": message})
    assert status == 200
    deps = body["dependencies"]
    dep_ids = [d["id"] for d in deps]
    assert len(dep_ids) == len(set(dep_ids)), "dependencies must be deduplicated"
    assert "dep:payment-gateway" in dep_ids
    assert "dep:password-recovery" in dep_ids
    assert "dep:availability" in dep_ids
    assert "dep:translation-owner" in dep_ids
    assert "dep:consent" in dep_ids
    assert "dep:stock-management" in dep_ids
    for dep in deps:
        assert dep["classification"] == "potential_dependency"
        assert dep["trigger"] in message
        assert dep["evidence"] in message


def test_conflict_detection_covers_deadline_budget_date_scope_and_responsibility():
    msg = (
        "We need the project ASAP with no urgency. "
        "The deadline is 15 March 2026 and launch by 30 June 2026. "
        "Budget is ₹20,000. Our budget is ₹50,000. "
        "Build a simple website with advanced modules. "
        "The client will provide all content. The developer must prepare all website content."
    )
    status, body = post({"message": msg})
    assert status == 200
    conflict_ids = {c["id"] for c in body["conflicts"]}
    assert {
        "conflict:deadline-urgency",
        "conflict:multiple-dates",
        "conflict:multiple-budgets",
        "conflict:scope-complexity",
        "conflict:content-responsibility",
    } <= conflict_ids
    for conflict in body["conflicts"]:
        assert conflict["classification"] == "unresolved_conflict"
        assert conflict["statement_a"] in msg
        assert conflict["statement_b"] in msg
        assert conflict["evidence_a"] in msg
        assert conflict["evidence_b"] in msg
        assert conflict["resolution_question"].endswith("?")


def test_no_false_conflicts_on_consistent_request():
    status, body = post({"message": NORMAL_REQUEST})
    assert status == 200
    assert body["conflicts"] == []


def test_no_false_conflicts_on_budget_ranges_milestones_and_preferred_deadlines():
    # Budget range / alternatives
    status, body = post({"message": "Our budget is between ₹20,000 and ₹50,000."})
    assert status == 200
    assert not any(c["id"] == "conflict:multiple-budgets" for c in body["conflicts"])

    status, body = post({"message": "Budget is ₹20,000 to ₹50,000."})
    assert status == 200
    assert not any(c["id"] == "conflict:multiple-budgets" for c in body["conflicts"])

    # Distinct milestones
    status, body = post({"message": "Design due by 15 March 2026 and final launch by 30 June 2026."})
    assert status == 200
    assert not any(c["id"] == "conflict:multiple-dates" for c in body["conflicts"])

    # Preferred vs hard deadline
    status, body = post({"message": "Ideally ready by 15 March 2026. Hard deadline is 30 June 2026."})
    assert status == 200
    assert not any(c["id"] == "conflict:multiple-dates" for c in body["conflicts"])

    # Simple website with ordinary features is NOT a scope-complexity conflict
    status, body = post({"message": "Build a simple website with a home page, about page and contact form."})
    assert status == 200
    assert not any(c["id"] == "conflict:scope-complexity" for c in body["conflicts"])


def test_phase5_alternative_budget_scenarios_preserve_values_without_false_conflict():
    message = (
        "We have a budget of ₹30,000 for the basic website. "
        "If we include advanced payment and analytics features, we can increase the budget to ₹50,000."
    )
    status, body = post({"message": message})
    assert status == 200

    budget_requirements = [
        item for item in body["extracted_requirements"]
        if item["category"] == "budget_and_pricing"
    ]
    assert any("₹30,000" in item["requirement"] for item in budget_requirements)
    assert any("₹50,000" in item["requirement"] for item in budget_requirements)
    assert all(item["evidence"] in message for item in budget_requirements)
    assert not any(conflict["id"] == "conflict:multiple-budgets" for conflict in body["conflicts"])


def test_phase5_simple_website_features_are_not_scope_conflict():
    message = (
        "Develop a simple website with a homepage, about page, contact page, "
        "image gallery and enquiry form."
    )
    status, body = post({"message": message})
    assert status == 200

    requirements = body["extracted_requirements"]
    stated = " ".join(item["requirement"] for item in requirements)
    for feature in ("homepage", "about page", "contact page", "image gallery", "enquiry form"):
        assert feature in stated.lower()
    assert any(item["expression"].lower() == "simple" for item in body["vague_expressions"])
    assert not any(conflict["id"] == "conflict:scope-complexity" for conflict in body["conflicts"])


def test_phase5_preferred_flexible_deadline_is_not_conflict():
    message = (
        "The project should preferably be completed by 15 February 2027, "
        "but the deadline is flexible if additional development time is required."
    )
    status, body = post({"message": message})
    assert status == 200
    deadline = [
        item for item in body["extracted_requirements"]
        if item["category"] == "deadline_and_time_constraints"
    ]
    assert any("15 February 2027" in item["requirement"] for item in deadline)
    assert any("flexible" in item["requirement"].lower() for item in deadline)
    assert not any(conflict["category"] == "date" for conflict in body["conflicts"])


def test_phase5_milestone_dates_are_preserved_without_false_conflict():
    message = (
        "Complete the UI design by 10 January 2027, finish backend development by "
        "25 January 2027, and deliver the complete application by 15 February 2027."
    )
    status, body = post({"message": message})
    assert status == 200
    deadline = [
        item for item in body["extracted_requirements"]
        if item["category"] == "deadline_and_time_constraints"
    ]
    combined = " ".join(item["requirement"] for item in deadline)
    for date in ("10 January 2027", "25 January 2027", "15 February 2027"):
        assert date in combined
    assert not any(conflict["id"] == "conflict:multiple-dates" for conflict in body["conflicts"])


def test_phase5_genuine_same_scope_conflicts_remain_detected():
    cases = (
        ("Budget is ₹20,000 for the website. Our budget is ₹50,000 for the website.", "conflict:multiple-budgets"),
        ("The final delivery date is 10 January 2027. Final delivery is 15 February 2027.", "conflict:multiple-dates"),
        ("The client will provide all content. The developer must prepare all website content.", "conflict:content-responsibility"),
        ("Build a simple website with advanced modules.", "conflict:scope-complexity"),
    )
    for message, conflict_id in cases:
        status, body = post({"message": message})
        assert status == 200
        assert any(conflict["id"] == conflict_id for conflict in body["conflicts"])
        for conflict in body["conflicts"]:
            assert conflict["evidence_a"] in message
            assert conflict["evidence_b"] in message


def test_unicode_indian_currency_and_emoji_handled_safely():
    msg = "Need an online store 🚀 with budget ₹75,000.50 and delivery by 12.05.2026."
    status, body = post({"message": msg})
    assert status == 200
    assert body["processing_status"]["status"] == "completed"
    budget_reqs = [r for r in body["extracted_requirements"] if r["category"] == "budget_and_pricing"]
    assert any("₹75,000.50" in r["requirement"] for r in budget_reqs)
    for r in body["extracted_requirements"]:
        assert r["evidence"] in msg


def test_max_length_8000_chars_is_accepted():
    base = "We need a website with a contact form. "
    msg = (base * (8000 // len(base) + 1))[:8000]
    status, body = post({"message": msg})
    assert status == 200
    assert body["processing_status"]["status"] == "completed"


ECOMMERCE_REGRESSION_REQUEST = (
    "I want to develop an e-commerce website for selling clothes and accessories. "
    "The website should include a homepage, product catalogue, shopping cart, user registration, "
    "login and online payment. Customers should be able to search for products and track their orders. "
    "The website should be modern and user-friendly. The project should be completed within 45 days. "
    "The budget is ₹75,000."
)


def test_ecommerce_request_extracts_atomic_requirements_without_duplicates():
    status, body = post({"message": ECOMMERCE_REGRESSION_REQUEST})
    assert status == 200

    requirements = body["extracted_requirements"]
    texts = [item["requirement"] for item in requirements]
    categories = {item["category"] for item in requirements}

    # Exact source evidence is retained for every extracted requirement.
    assert all(item["requirement"] in ECOMMERCE_REGRESSION_REQUEST for item in requirements)
    assert all(item["evidence"] in ECOMMERCE_REGRESSION_REQUEST for item in requirements)

    type_items = [item for item in requirements if item["category"] == "project_type"]
    assert len(type_items) == 1
    assert "e-commerce website" in type_items[0]["requirement"].lower()
    assert "clothes and accessories" in type_items[0]["requirement"].lower()

    homepage = [item for item in requirements if "homepage" in item["requirement"].lower()]
    assert len(homepage) == 1
    assert homepage[0]["category"] == "pages_or_sections"

    features = [
        item["requirement"].lower()
        for item in requirements
        if item["category"] == "features_and_functionality"
    ]
    assert any("search" in item and "product" in item for item in features)
    assert any("track" in item and "order" in item for item in features)
    assert any("product catalogue" in item for item in features)
    assert "budget_and_pricing" in categories
    assert any("₹75,000" in item["requirement"] for item in requirements)
    assert any("45 days" in item["requirement"] for item in requirements)

    # No exact duplicate requirement/category pair survives extraction.
    pairs = [(item["category"], item["requirement"].casefold()) for item in requirements]
    assert len(pairs) == len(set(pairs))


def test_ecommerce_brief_keeps_vague_terms_and_dependencies_unconfirmed():
    response = client.post("/api/brief", json={"message": ECOMMERCE_REGRESSION_REQUEST})
    assert response.status_code == 200
    body = response.json()

    unclear = [
        item["text"].lower()
        for item in body["checklist"]
        if item["classification"] == "unclear"
    ]
    assert any("modern" in item for item in unclear)
    assert any("user-friendly" in item for item in unclear)

    features = next(section for section in body["brief"]["sections"] if section["key"] == "features")
    feature_text = " ".join(item["text"].lower() for item in features["items"])
    assert "password recovery" not in feature_text
    assert "https" not in feature_text

    scope = next(section for section in body["brief"]["sections"] if section["key"] == "scope")
    assert sum("homepage" in item["text"].lower() for item in scope["items"]) == 1
    overview = next(section for section in body["brief"]["sections"] if section["key"] == "overview")
    assert sum(item["text"].lower().startswith("project type: e-commerce") for item in overview["items"]) == 1
