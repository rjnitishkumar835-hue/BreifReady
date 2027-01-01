"""Broad regression matrix for realistic freelancer/client request analysis.

The matrix deliberately checks invariants that must hold for every request:
evidence is never invented, vague wording is not silently confirmed, and the
response remains structurally complete.  Domain-specific rows additionally
check project-type recognition and important extracted phrases.
"""

import pytest

from app.services.analysis_service import analyse


MATRIX = [
    ("portfolio", "Build a portfolio website for a photographer with a gallery.", "Portfolio", "gallery"),
    ("ecommerce", "Build an e-commerce website with products, a cart and checkout.", "E-commerce store", "checkout"),
    ("mobile", "Create a mobile application for fitness tracking on iOS and Android.", "Mobile application", "fitness"),
    ("college", "Create a college management system for students and staff.", "College management system", "students"),
    ("healthcare", "Build a doctor appointment booking system for a hospital.", "Healthcare appointment system", "appointment"),
    ("learning", "Build an online learning platform with courses and quizzes.", "Online learning platform", "courses"),
    ("tasks", "Create a task management application for distributed teams.", "Task management application", "teams"),
    ("food", "Build a food delivery application with restaurants and driver tracking.", "Food delivery application", "driver tracking"),
    ("finance", "Build a banking management application with accounts and transactions.", "Finance management application", "transactions"),
    ("inventory", "Build an inventory management system for warehouses and stock alerts.", "Inventory management system", "stock alerts"),
    ("real_estate", "Build a real estate website for property listings and enquiries.", "Real estate platform", "property listings"),
    ("events", "Build an event management application for registrations and schedules.", "Event management application", "registrations"),
    ("vague", "Make it modern, simple and user-friendly as soon as possible.", None, "modern"),
    ("technical", "Build a React web application using Next.js v1.2, PostgreSQL and REST API at https://example.com.", "Web application", "PostgreSQL"),
    ("budgets", "Basic scope costs ₹75,000; an advanced payment option would cost ₹120,000.", None, "₹75,000"),
    ("flexible_target", "Target launch is 15 August 2026, but the date is flexible.", None, "15 August 2026"),
    ("milestones", "Prototype by 01/06/2026, beta by 15/06/2026 and launch by 30/06/2026.", None, "beta"),
    ("real_deadline_conflict", "The deadline is 10 June 2026, but delivery is required on 20 June 2026.", None, "10 June 2026"),
    ("real_budget_conflict", "The agreed budget is ₹50,000, but the final budget is ₹30,000 for the same scope.", None, "₹50,000"),
    ("responsibilities", "Client provides copy and images; developer handles hosting, deployment and backups.", None, "hosting"),
    ("long_paragraph", "We need a client portal website for our small business that explains services, captures enquiries, supports login, works on mobile, loads quickly, and can be maintained by one freelancer while the client supplies brand assets and copy.", "Web portal", "brand assets"),
    ("bullets", "- Build a website\\n- Add login\\n- Add search\\n- Budget: ₹40,000", "Website", "search"),
    ("numbered_list", "1. Product catalogue\\n2. Shopping cart\\n3. Online payment\\n4. Launch by 12.05.2026", None, "Shopping cart"),
    ("indian_currency", "Create a website with a budget of ₹75,000 and a contingency of ₹7,500.", "Website", "₹75,000"),
    ("decimals_versions", "Use React 19.0, Node 22.1 and a 2.5% service fee.", None, "React 19.0"),
    ("dates", "Kickoff on 2026-04-01, review on 15/04/2026 and release on April 30, 2026.", None, "2026-04-01"),
    ("urls_terms", "Integrate Stripe, OAuth 2.0 and https://api.example.com/v2 for payments.", None, "payments"),
    ("misspellings", "Plz bild a modren websit with logn and paymant, budget 50000.", None, "budget"),
    ("explicit_and_vague", "Build a booking website with login; make the design premium and seamless.", "Website", "booking"),
    ("missing_constraints", "We need a website for our bakery with a contact form.", "Website", "contact form"),
    ("near_limit", ("Build a website for a community organisation. " * 125) + "Include a contact form.", "Website", "community organisation"),
]


@pytest.mark.parametrize("name,message,expected_type,required_phrase", MATRIX, ids=[row[0] for row in MATRIX])
def test_realistic_input_matrix_preserves_evidence_and_schema(name, message, expected_type, required_phrase):
    result = analyse(message)

    assert result.original_request == message
    assert result.processing_status.status == "completed"
    assert result.processing_status.requirements_extracted >= 1, name
    assert result.project_overview.project_type == expected_type

    extracted = result.extracted_requirements
    searchable_output = " ".join(
        item.requirement for item in extracted
    ) + " " + " ".join(item.evidence for item in result.dependencies)
    assert required_phrase.lower() in searchable_output.lower(), name
    for item in extracted:
        assert item.requirement in message
        assert item.evidence in message

    for item in result.vague_expressions:
        assert item.expression in message
        assert item.evidence in message


def test_matrix_distinguishes_milestones_from_contradictory_deadlines():
    milestones = analyse(MATRIX[16][1])
    conflict = analyse(MATRIX[17][1])

    assert not any("deadline" in item.reason.lower() for item in milestones.conflicts)
    assert conflict.conflicts


def test_matrix_keeps_scenario_budgets_separate():
    result = analyse(MATRIX[14][1])
    budget_items = [item for item in result.extracted_requirements if item.category == "budget_and_pricing"]

    assert len(budget_items) >= 2
    assert not result.conflicts


def test_matrix_missing_budget_and_timeline_are_unconfirmed():
    result = analyse(MATRIX[29][1])
    missing_categories = {item.category for item in result.unspecified_information}

    assert "budget_and_pricing" in missing_categories
    assert "deadline_and_time_constraints" in missing_categories
    assert all(item.evidence is None for item in result.unspecified_information)
