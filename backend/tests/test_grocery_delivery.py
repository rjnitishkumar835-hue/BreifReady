"""Regression coverage for the online grocery delivery request from the PDF.

The request is retained verbatim. These tests protect the general pipeline
behaviour exposed by that document: whole-project typing, complete clauses,
context-aware classification, split responsibilities and relevant deps.
"""

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)

GROCERY_DELIVERY_REQUEST = (
    "I want to develop an online grocery delivery application for Android with a web-based admin "
    "dashboard. Customers should be able to register, browse grocery products, add items to their "
    "cart, place orders and pay through UPI or cash on delivery. They should also be able to track "
    "their orders and view previous purchases. The admin should manage products, prices, stock "
    "availability, customer accounts and orders. The application should support English and Tamil. "
    "Use Flutter for Android, React for the admin dashboard, FastAPI for the backend and PostgreSQL "
    "for the database. The budget is ₹1,50,000. The expected launch date is 30 March 2027. The "
    "client will provide the company logo and product images, while the developer handles "
    "development, testing and deployment. The final delivery should include source code, deployment "
    "documentation and one month of bug-fixing support."
)


def analyse_body():
    response = client.post("/api/analyse", json={"message": GROCERY_DELIVERY_REQUEST})
    assert response.status_code == 200
    return response.json()


def brief_body():
    response = client.post("/api/brief", json={"message": GROCERY_DELIVERY_REQUEST})
    assert response.status_code == 200
    return response.json()


def _items_containing(body, phrase):
    needle = phrase.casefold()
    return [
        item
        for item in body["extracted_requirements"]
        if needle in item["requirement"].casefold()
    ]


def test_grocery_project_type_is_application_not_admin_dashboard():
    body = analyse_body()

    assert body["project_overview"]["project_title"] == "Online Grocery Delivery Application"
    assert body["project_overview"]["project_type"] == "Online Grocery Delivery Application"
    assert body["project_overview"]["project_types"] == ["Online Grocery Delivery Application"]
    assert "dashboard" not in body["project_overview"]["project_type"].casefold()
    assert body["project_overview"]["project_type_evidence"] in GROCERY_DELIVERY_REQUEST

    project_type_items = [
        item for item in body["extracted_requirements"] if item["category"] == "project_type"
    ]
    assert len(project_type_items) == 1
    assert project_type_items[0]["evidence"] == GROCERY_DELIVERY_REQUEST.split(". ")[0]
    assert not any(
        item["category"] == "project_type" and item["requirement"].strip() == "Dashboard"
        for item in body["extracted_requirements"]
    )


def test_grocery_requirements_are_complete_and_evidence_backed():
    body = analyse_body()
    requirements = body["extracted_requirements"]

    expected_phrases = [
        "Customers should be able to register",
        "add items to their cart",
        "pay through UPI or cash on delivery",
        "track their orders and view previous purchases",
        "admin should manage products, prices, stock availability, customer accounts and orders",
        "support English and Tamil",
        "Flutter for Android",
        "React for the admin dashboard",
        "FastAPI for the backend",
        "PostgreSQL for the database",
        "budget is ₹1,50,000",
        "launch date is 30 March 2027",
        "client will provide the company logo and product images",
        "developer handles development, testing and deployment",
        "source code, deployment documentation and one month of bug-fixing support",
    ]
    for phrase in expected_phrases:
        matches = _items_containing(body, phrase)
        assert matches, f"Missing complete requirement for: {phrase}"
        assert all(item["evidence"] in GROCERY_DELIVERY_REQUEST for item in matches)
        assert all(item["requirement"] in GROCERY_DELIVERY_REQUEST for item in matches)

    # The old fragment-only records must not return.
    requirement_texts = {item["requirement"].strip() for item in requirements}
    assert "prices" not in requirement_texts
    assert "customer accounts" not in requirement_texts
    assert "be able to track their orders" not in requirement_texts

    # No duplicate category/text records and no unsupported evidence.
    keys = [(item["category"], item["requirement"].casefold()) for item in requirements]
    assert len(keys) == len(set(keys))
    assert body["coverage"]["unsupported_requirements"] == []
    assert body["coverage"]["unrepresented_segments"] == []
    assert body["coverage"]["status"] == "complete"


def test_grocery_classification_boundaries():
    body = analyse_body()

    admin = _items_containing(body, "admin should manage products")[0]
    assert admin["category"] == "features_and_functionality"
    assert "budget_and_pricing" not in admin["categories"]

    budget = [
        item for item in body["extracted_requirements"]
        if item["category"] == "budget_and_pricing"
    ]
    assert len(budget) == 1
    assert "₹1,50,000" in budget[0]["requirement"]
    assert "prices" not in budget[0]["requirement"].casefold()

    source = _items_containing(body, "source code")[0]
    assert source["category"] == "other_deliverables"

    developer = _items_containing(body, "developer handles development")[0]
    assert developer["category"] == "responsibilities"
    assert developer["requirement"].startswith("the developer handles")

    client = _items_containing(body, "client will provide the company logo")[0]
    assert client["category"] == "responsibilities"

    language = _items_containing(body, "English and Tamil")[0]
    assert language["category"] == "features_and_functionality"


def test_grocery_dependencies_are_relevant_and_rtl_is_not_suggested():
    body = analyse_body()
    ids = {item["id"] for item in body["dependencies"]}

    assert {
        "dep:payment-gateway",
        "dep:stock-management",
        "dep:order-tracking",
        "dep:translation-owner",
    } <= ids
    assert "dep:rtl" not in ids
    assert all(item["classification"] == "potential_dependency" for item in body["dependencies"])
    assert all(item["evidence"] in GROCERY_DELIVERY_REQUEST for item in body["dependencies"])


def test_grocery_brief_sections_and_questions_are_specific():
    body = brief_body()
    sections = {section["key"]: section for section in body["brief"]["sections"]}

    assert "Project title: Online Grocery Delivery Application" in sections["overview"]["display"]
    assert "Project type: Online Grocery Delivery Application" in sections["overview"]["display"]
    assert "Project type: Dashboard" not in sections["overview"]["display"]

    assert "source code" in sections["deliverables"]["display"].lower()
    assert "development" in sections["developer_responsibilities"]["display"].lower()
    assert "testing" in sections["developer_responsibilities"]["display"].lower()
    assert "deployment" in sections["developer_responsibilities"]["display"].lower()
    assert "company logo" in sections["client_responsibilities"]["display"].lower()
    assert "product images" in sections["client_responsibilities"]["display"].lower()
    assert "₹1,50,000" in sections["budget"]["display"]
    assert "prices" not in sections["budget"]["display"].lower()

    questions = [question["question"].lower() for question in body["questions"]]
    assert not any("what type of project" in question for question in questions)
    assert not any("which pages or sections" in question for question in questions)
    assert not any("rtl" in question for question in questions)
    assert any("payment" in question for question in questions)
    assert any("order-tracking" in question or "order tracking" in question for question in questions)
