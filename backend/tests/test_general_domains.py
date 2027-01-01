"""Domain-neutral regression scenarios across unrelated industries.

These cases deliberately avoid grocery/learning vocabulary. They verify that
the reusable grammar, evidence and classification mechanisms generalise.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


DOMAIN_CASES = [
    (
        "Veterinary clinic",
        "Veterinary Clinic Appointment System",
        (
            "I want to develop a veterinary clinic appointment system for pet owners and clinic staff. "
            "Pet owners should register pets, book appointments, receive vaccination reminders and view "
            "medical history. Staff should manage appointment slots, update treatment notes and send "
            "follow-up messages. Use a web API and a small database. Budget is $9,000 and launch by "
            "18 October 2027. The client will provide clinic branding; the developer will handle testing "
            "and deployment."
        ),
        [
            "Pet owners should register pets",
            "book appointments",
            "Staff should manage appointment slots",
            "Budget is $9,000",
            "18 October 2027",
            "developer will handle testing",
        ],
    ),
    (
        "Construction reporting",
        "Construction Project Reporting Portal",
        (
            "I want to develop a construction project reporting portal for site engineers and clients. "
            "Engineers should upload daily progress photos, record material usage and flag delays. Clients "
            "should view timelines, approve invoices and download completion reports. Use React and "
            "PostgreSQL. The project budget is ₹12,00,000 and the first release is due by 30 November 2027. "
            "The developer must provide source code and deployment documentation."
        ),
        [
            "Engineers should upload daily progress photos",
            "record material usage",
            "Clients should view timelines",
            "₹12,00,000",
            "30 November 2027",
            "source code",
        ],
    ),
    (
        "Music lessons",
        "Music Lesson Scheduling Application",
        (
            "I want to develop a music lesson scheduling application for teachers and students. Teachers "
            "should set availability, schedule lessons, upload practice notes and track attendance. "
            "Students should book lessons, join video sessions and receive reminders. The application should "
            "support English and Spanish. Budget is €18,000 and launch on 12 January 2028."
        ),
        [
            "Teachers should set availability",
            "schedule lessons",
            "Students should book lessons",
            "support English and Spanish",
            "€18,000",
            "12 January 2028",
        ],
    ),
    (
        "Auto repair",
        "Auto Repair Workshop Management System",
        (
            "I want to develop an auto repair workshop management system for service advisors and "
            "mechanics. Service advisors should create repair orders, approve estimates and notify "
            "customers. Mechanics should update job status, record parts used and complete inspection "
            "checklists. Use FastAPI and React. Budget is $24,000 with a pilot in Q2 2028."
        ),
        [
            "Service advisors should create repair orders",
            "approve estimates",
            "Mechanics should update job status",
            "record parts used",
            "$24,000",
            "Q2 2028",
        ],
    ),
    (
        "Event coordination",
        "Event Planning Coordination Platform",
        (
            "I want to develop an event planning coordination platform for planners and vendors. Planners "
            "should create event timelines, assign tasks, manage guest lists and track event budgets. "
            "Vendors should confirm availability, upload quotes and update delivery status. The platform "
            "must support English, French and German. Launch by 05 May 2028; the approved budget is £35,000."
        ),
        [
            "Planners should create event timelines",
            "manage guest lists",
            "track event budgets",
            "Vendors should confirm availability",
            "English, French and German",
            "£35,000",
        ],
    ),
]


@pytest.mark.parametrize(("name", "expected_type", "message", "phrases"), DOMAIN_CASES)
def test_unfamiliar_domains_keep_type_actors_values_and_evidence(name, expected_type, message, phrases):
    response = client.post("/api/analyse", json={"message": message})
    assert response.status_code == 200
    body = response.json()

    assert body["project_overview"]["project_title"] == expected_type
    assert body["project_overview"]["project_type"] == expected_type
    assert body["project_overview"]["project_type_evidence"] in message

    requirements = body["extracted_requirements"]
    for phrase in phrases:
        assert any(phrase.casefold() in item["requirement"].casefold() for item in requirements), (
            f"{name}: missing {phrase!r}"
        )

    for item in requirements:
        assert item["requirement"] in message
        assert item["evidence"] in message
        assert item["source_start"] is not None
        assert item["source_end"] > item["source_start"]

    keys = [(item["category"], item["requirement"].casefold()) for item in requirements]
    assert len(keys) == len(set(keys))
    assert body["coverage"]["unsupported_requirements"] == []
    assert body["coverage"]["status"] == "complete", body["coverage"]["unrepresented_segments"]


def test_event_budget_tracking_feature_is_not_project_budget():
    message = DOMAIN_CASES[4][2]
    body = client.post("/api/analyse", json={"message": message}).json()

    feature = next(
        item for item in body["extracted_requirements"]
        if "track event budgets" in item["requirement"].casefold()
    )
    assert feature["category"] == "features_and_functionality"
    assert "budget_and_pricing" not in feature["categories"]

    budget = next(
        item for item in body["extracted_requirements"]
        if item["category"] == "budget_and_pricing" and "£35,000" in item["requirement"]
    )
    assert budget is not None
