"""Domain-neutral tests for the analysis pipeline invariants."""

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def analyse(message: str) -> dict:
    response = client.post("/api/analyse", json={"message": message})
    assert response.status_code == 200
    return response.json()


def test_lossless_segmentation_preserves_lists_urls_versions_and_values():
    message = (
        "Build a SaaS dashboard.\n"
        "1. Use React 19.0 and https://api.example.com/v2.\n"
        "2. Budget: ₹75,000.50; launch on 12.05.2027.\n"
        "- Support 2.5% tax calculations."
    )
    body = analyse(message)

    assert body["original_request"] == message
    assert body["coverage"]["unsupported_requirements"] == []
    for item in body["extracted_requirements"]:
        assert item["requirement"] in message
        assert item["evidence"] in message
        assert item["source_start"] is not None
        assert item["source_end"] > item["source_start"]


def test_context_prefers_main_purpose_over_feature_modules():
    body = analyse("Build a learning management system with a discussion forum and an admin dashboard.")

    assert body["project_overview"]["project_type"] == "Online learning platform"
    assert body["project_overview"]["project_types"] == ["Online learning platform"]


def test_semantic_duplicate_phrasing_is_merged_without_losing_evidence():
    body = analyse("The application includes login. Login is required for users.")
    feature_items = [
        item for item in body["extracted_requirements"]
        if item["category"] == "features_and_functionality"
    ]

    assert len(feature_items) == 1
    assert len(feature_items[0]["evidence_quotes"]) == 2
    assert body["coverage"]["duplicate_groups"] == []


def test_coverage_flags_a_meaningful_unrepresented_segment():
    body = analyse("Build a website. The client has a very specific internal policy.")

    assert body["coverage"]["status"] == "review_required"
    assert body["coverage"]["unrepresented_segments"]
    assert body["processing_status"]["warnings"]


def test_no_inferred_requirement_can_pass_evidence_validation():
    body = analyse("Build a website with a contact form.")

    assert body["coverage"]["unsupported_requirements"] == []
    assert all(item["requirement"] in body["original_request"] for item in body["extracted_requirements"])
    assert not any("authentication" in item["requirement"].lower() for item in body["extracted_requirements"])


def test_informal_bullet_request_with_typos_remains_complete_and_evidence_backed():
    message = (
        "hi, need a pet grooming booking app.\n"
        "- users can book appointmnts, choose a groomer and pay after service\n"
        "- admin can manage bookings, groomers and prices\n"
        "- budget around $4000, launch in 6 weeks\n"
        "pls send source code and docs"
    )
    body = analyse(message)
    texts = [item["requirement"] for item in body["extracted_requirements"]]

    assert body["project_overview"]["project_title"] == "Pet Grooming Booking Application"
    assert any("users can book appointmnts" in text for text in texts)
    assert any("admin can manage bookings" in text for text in texts)
    assert any("$4000" in text and "6 weeks" in text for text in texts)
    assert any("source code" in text for text in texts)
    assert any(text.strip() == "docs" for text in texts)
    assert not any(text.strip().lower() == "need a pet grooming booking app" for text in texts)
    assert body["coverage"]["status"] == "complete"
    assert body["coverage"]["unsupported_requirements"] == []
    for item in body["extracted_requirements"]:
        assert item["requirement"] in message
        assert item["evidence"] in message


def test_project_titles_are_concise_objective_based_and_not_component_names():
    cases = {
        "Build a personal expense tracking app.": "Personal Expense Tracking Application",
        "We need an inventory management system.": "Inventory Management System",
        "Create an event booking and ticketing platform.": "Event Booking And Ticketing Platform",
        "Hospital management system for a clinic.": "Hospital Management System",
        "Make a website for a neighborhood bakery.": "Neighborhood Bakery Website",
    }
    for message, expected in cases.items():
        body = analyse(message)
        title = body["project_overview"]["project_title"]
        assert title == expected, (message, title)
        assert len(title) <= 80
        assert title.lower() != "dashboard"


def test_unfamiliar_domain_preserves_roles_actions_budget_range_and_schedule():
    message = (
        "Build a neighborhood repair cooperative service for residents and technicians. "
        "Residents should create service requests, attach photos, choose appointment windows "
        "and receive status updates. Technicians should claim jobs, record parts used and send "
        "completion notes. Use an API with a small database. Budget is between $8,000 and "
        "$12,000, with a pilot in Q3."
    )
    body = analyse(message)
    requirements = body["extracted_requirements"]
    texts = [item["requirement"] for item in requirements]

    assert body["project_overview"]["project_type"] == "Neighborhood Repair Cooperative Service"
    assert body["project_overview"]["project_title"] == "Neighborhood Repair Cooperative Service"
    assert any("Residents should create service requests" in text for text in texts)
    assert any("Technicians should claim jobs" in text for text in texts)
    assert any("$8,000" in text and "$12,000" in text for text in texts)
    budget = next(item for item in requirements if item["category"] == "budget_and_pricing")
    assert "deadline_and_time_constraints" in budget["categories"]
    assert body["coverage"]["status"] == "complete"
    assert body["coverage"]["unsupported_requirements"] == []
