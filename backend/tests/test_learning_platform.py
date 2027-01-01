"""Regression coverage for a complete online-learning platform request.

This is intentionally a normal client request fixture, not a production
special case. Assertions focus on reusable guarantees: domain classification,
evidence preservation, category boundaries, dependency relevance and useful
clarifications.
"""

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)

LEARNING_PLATFORM_REQUEST = (
    "I want to develop a comprehensive online learning platform for college students, faculty members "
    "and administrators. The platform should be accessible through desktop computers, tablets and mobile "
    "phones. The student module must include user registration, login, profile management, course browsing, "
    "course enrolment, recorded video lectures, downloadable study materials, assignment submissions and "
    "progress tracking. Students should also be able to attend live online classes, participate in discussion "
    "forums and receive notifications about upcoming classes, assignment deadlines and examination schedules. "
    "The faculty module should allow teachers to create and manage courses, upload recorded lectures, upload "
    "PDF notes, create assignments, evaluate student submissions, publish marks and communicate with enrolled "
    "students. Faculty members should also be able to schedule live classes and view student participation "
    "reports. The administrator module should include a dashboard for managing students, faculty members, "
    "courses, payments and platform activities. Administrators should be able to activate or deactivate "
    "accounts, manage course categories, monitor transactions and generate monthly reports. The platform "
    "must support online payments for paid courses. Students should receive payment confirmation after "
    "successful transactions. Failed payments should not result in course enrolment. The system should also "
    "support refunds for eligible transactions. The application should support English and Tamil languages. "
    "It should have a responsive interface and provide a smooth experience even on slower internet "
    "connections. The design should be modern, attractive, professional and easy to navigate. We prefer "
    "React for the frontend, FastAPI for the backend and PostgreSQL for the database. JWT authentication "
    "should be implemented with role-based access control for students, faculty and administrators. The "
    "application should be deployed using Docker. The platform should support at least 2,000 concurrent "
    "users. The main dashboard should load within 2 seconds under the agreed testing conditions. The client "
    "will provide recorded lecture videos, PDF study materials, the company logo and existing course "
    "information. However, the developer must prepare course descriptions, create the user interface designs "
    "and provide technical documentation. The project budget is ₹2,50,000 for the complete platform. If "
    "advanced analytics and AI-based personalised course recommendations are included, the budget can "
    "increase to ₹3,25,000. We would prefer to launch the platform by 1 March 2027. However, this date is "
    "flexible by up to two weeks if additional development time is required. The first milestone is UI "
    "design completion by 20 January 2027. The second milestone is backend and database implementation by "
    "5 February 2027. The third milestone is complete frontend and backend integration by 20 February 2027. "
    "Final testing and deployment should be completed before the launch. The developer must provide the "
    "complete source code, deployment instructions and technical documentation. The platform should include "
    "basic maintenance support for three months after deployment."
)


def analyse_request(message=LEARNING_PLATFORM_REQUEST):
    response = client.post("/api/analyse", json={"message": message})
    assert response.status_code == 200
    return response.json()


def brief_request(message=LEARNING_PLATFORM_REQUEST):
    response = client.post("/api/brief", json={"message": message})
    assert response.status_code == 200
    return response.json()


def test_learning_platform_type_wins_over_forum_feature():
    body = analyse_request()

    assert body["project_overview"]["project_type"] == "Online learning platform"
    assert "online learning platform" in body["project_overview"]["project_type_evidence"].lower()
    assert not any(
        item["category"] == "project_type" and "forum" in item["requirement"].lower()
        for item in body["extracted_requirements"]
    )


def test_learning_platform_aliases_are_recognised_without_forum_override():
    for phrase in ("learning management system", "LMS", "online course platform", "e-learning system"):
        body = analyse_request(f"Build a {phrase} with discussion forums for students.")
        assert body["project_overview"]["project_type"] == "Online learning platform"


def test_learning_platform_extracts_all_role_modules_and_explicit_details():
    body = analyse_request()
    text = " ".join(item["requirement"].lower() for item in body["extracted_requirements"])

    for phrase in (
        "user registration", "login", "profile management", "course browsing",
        "course enrolment", "recorded video lectures", "downloadable study materials",
        "assignment submissions", "progress tracking", "live online classes",
        "discussion forums", "notifications", "create and manage courses", "upload pdf notes",
        "evaluate student submissions", "publish marks", "student participation reports",
        "activate or deactivate accounts", "course categories", "monitor transactions",
        "monthly reports", "payment confirmation", "failed payments", "refunds",
        "english and tamil", "desktop computers", "tablets", "mobile phones",
        "react", "fastapi", "postgresql", "jwt", "role-based access control",
        "docker", "2,000 concurrent users", "2 seconds", "source code",
        "deployment instructions", "technical documentation", "maintenance support",
    ):
        assert phrase in text, phrase


def test_learning_platform_evidence_and_duplicate_guarantees():
    body = analyse_request()
    requirements = body["extracted_requirements"]
    pairs = [(item["category"], item["requirement"].casefold()) for item in requirements]

    assert len(pairs) == len(set(pairs))
    assert all(item["requirement"] in LEARNING_PLATFORM_REQUEST for item in requirements)
    assert all(item["evidence"] in LEARNING_PLATFORM_REQUEST for item in requirements)
    assert body["processing_status"]["requirements_extracted"] == len(requirements)


def test_learning_platform_category_boundaries_and_milestones():
    body = analyse_request()
    by_category = {
        category: [item["requirement"] for item in body["extracted_requirements"] if item["category"] == category]
        for category in {
            "budget_and_pricing",
            "deadline_and_time_constraints",
            "technical_constraints",
            "responsibilities",
            "other_deliverables",
        }
    }

    budget = " ".join(by_category["budget_and_pricing"])
    timeline = " ".join(by_category["deadline_and_time_constraints"])
    technical = " ".join(by_category["technical_constraints"])
    responsibilities = " ".join(by_category["responsibilities"])
    deliverables = " ".join(by_category["other_deliverables"])

    assert "₹2,50,000" in budget and "₹3,25,000" in budget
    assert all(date in timeline for date in ("1 March 2027", "20 January 2027", "5 February 2027", "20 February 2027"))
    assert "₹" not in technical
    assert "React" in technical and "FastAPI" in technical and "PostgreSQL" in technical
    assert "client will provide" in responsibilities.lower()
    assert "source code" in deliverables.lower() or "technical documentation" in deliverables.lower()


def test_learning_platform_dependencies_are_relevant_and_unconfirmed():
    body = analyse_request()
    ids = {item["id"] for item in body["dependencies"]}

    assert "dep:tax-shipping" not in ids
    assert {
        "dep:payment-gateway",
        "dep:video-conferencing",
        "dep:video-hosting",
        "dep:notification-channel",
        "dep:performance-testing",
    } <= ids
    assert all(item["classification"] == "potential_dependency" for item in body["dependencies"])
    assert all(item["evidence"] in LEARNING_PLATFORM_REQUEST for item in body["dependencies"])


def test_learning_platform_questions_do_not_repeat_known_type_or_flexibility():
    body = brief_request()
    questions = [item["question"].lower() for item in body["questions"]]
    vague = {item["expression"].lower() for item in body["analysis"]["vague_expressions"]}

    assert "accessible" not in vague
    assert "flexible" not in vague
    assert not any("what type of project" in question for question in questions)
    assert not any("what are the minimum/maximum acceptable limits" in question for question in questions)
    assert any("wcag" in question for question in questions)
    assert not any(question == other for index, question in enumerate(questions) for other in questions[index + 1 :])


def test_learning_platform_brief_has_overview_objectives_scope_and_confirmed_gaps_only():
    body = brief_request()
    sections = {section["key"]: section for section in body["brief"]["sections"]}

    assert sections["overview"]["status"] == "confirmed"
    assert sections["objectives"]["status"] == "confirmed"
    assert sections["scope"]["status"] == "confirmed"
    assert any("student module" in item["text"].lower() for item in sections["scope"]["items"])
    assert any("dashboard" in item["text"].lower() for item in sections["scope"]["items"])
    unresolved = " ".join(item["text"].lower() for item in sections["unresolved"]["items"])
    assert "no project type" not in unresolved
    assert "no pages, sections or screens were stated" not in unresolved
