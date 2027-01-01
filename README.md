# BriefReady

> **No guess should become a project requirement.**

BriefReady converts unclear client project requests into structured, editable project
briefs. It preserves exact evidence from the client's original wording, separates
confirmed requirements from unclear items, missing information, potential dependencies,
and unresolved conflicts, and keeps a human in the loop before anything becomes a
requirement.

**Team:** ARCHE · **Developer:** NITISH KUMAR R J · **Status:** Phase 5 Complete (Submission-ready)

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19 + Vite 8 + Tailwind CSS 4 (JavaScript / JSX) |
| Backend | Python 3.14 + FastAPI + Pydantic v2 + Uvicorn |
| Analysis Engine | Deterministic, rule-based Python engine (**no external AI API**) |
| Persistence | Browser `localStorage` (`briefready_projects_v1`, no database) |
| Backup & Restore | Versioned JSON export and import |
| PDF Export | `jsPDF` (lazy-loaded client-side multi-page PDF generator) |
| Testing | Pytest (backend) + Vitest & React Testing Library (frontend) |

---

## Architecture

```
Browser (React 19 + Vite + Tailwind)
  ├── Dashboard (live stats, recent briefs, New Brief trigger)
  ├── My Briefs (search, type/status filters, open, rename, duplicate, delete)
  ├── Settings (theme information, backup/restore, storage summary, clear data)
  ├── ProjectsPanel (create, open, switch, rename, delete, JSON backup/restore)
  ├── AnalyseRequest container
  │     ├── AnalysisResults (requirements, vague wording, conflicts, dependencies, gaps)
  │     ├── ProjectBrief (12-section editable brief with "To be confirmed" gaps)
  │     ├── ClientQuestions (prioritised, editable, copyable questions)
  │     └── RequirementsChecklist (pending / reviewed / completed statuses)
  ├── services/storage.js (versioned localStorage + structural validation)
  ├── services/backup.js (versioned JSON export/import validation)
  ├── services/pdf.js (multi-page PDF brief export with footers)
  └── services/api.js (/api proxy calls)
            │
            ▼
FastAPI Backend (stateless, deterministic)
  ├── GET  /api/health
  ├── POST /api/analyse   → analysis_service.py (segmentation, extraction,
  │                         vague/qualifier detection, dependencies, conflicts)
  ├── POST /api/brief     → brief_service.py (classification, 12-section brief,
  │                         context-aware questions, checklist)
  └── POST /api/checklist → stateless status update (text & evidence immutable)
```

---

## Key Features (Phases 1–5)

- **Requirement Intelligence (Phase 2 & 5.1):**
  - Improved sentence/clause segmentation preserving dotted dates (`12.05.2026`), decimals (`2.5`, `₹50,000.50`), URLs/domains (`example.com`), tech names (`Next.js`), version numbers, and common abbreviations (`Dr.`, `e.g.`, `i.e.`, `etc.`).
  - Extraction across 10 fixed requirement categories with exact substring evidence.
  - Conservative, context-sensitive vague & approximate-qualifier detection (e.g., flags *"around ₹50,000"* as approximate without flagging *"about page"* or measurable targets like *"load within 2 seconds"*).
  - **Potential Dependencies — To Be Confirmed** for payments/e-commerce, user authentication, booking/scheduling, multilingual support, privacy/GDPR/CCPA, and product catalogues/inventory.
  - **Unresolved Conflicts — Requires Client Confirmation** for deadline urgency, conflicting dates, conflicting budgets, scope complexity inconsistencies, and conflicting client/developer responsibilities.
- **Context-Aware Clarification Engine (Phase 3 & 5.2):**
  - Prioritised questions (`high` → `medium` → `low`) driven by conflicts, missing categories, vague/approximate wording (referencing the exact stated amount like `₹50,000`), and high/medium-impact dependencies.
  - Stable IDs and deduplication by ID and normalized text.
  - Edit, reset, and copy individual questions.
- **Classification & Evidence Traceability (Phase 3 & 5.3):**
  - Clear separation between `confirmed`, `unclear`, `missing`, `potential_dependency`, and `unresolved_conflict`.
  - Conflicting and approximate statements are never unconditionally classified as `confirmed`.
  - Every extracted item, conflict, dependency, and evidence-backed question retains exact substrings of the original request.
- **12-Section Project Brief & Checklist (Phase 3 & 5.3):**
  - Standard 12-section layout with missing fields reading **"To be confirmed"**.
  - Unresolved conflicts and potential dependencies appear only in **Unresolved information**, never as approved deliverables.
  - Checklist tracks `pending` / `reviewed` / `completed` without altering requirement text or evidence.
- **Project Management, Backup & PDF Export (Phase 4 & 5.5):**
  - Versioned `localStorage` persistence with automatic save/restore, quota handling, save indicator, and strict malformed-record rejection (backward-compatible with Phase 4 records lacking optional `conflicts`/`dependencies`).
  - Create, open, switch, inline rename, and delete projects with an accessible confirmation dialog.
  - Versioned JSON backup export/import with conflict preview and atomic merge.
  - Multi-page `jsPDF` export including overview, original request, confirmed/unclear/missing requirements, **Unresolved conflicts**, **Potential dependencies (NOT confirmed)**, clarification questions, checklist statuses, generation date, and page footers.
- **Live Dashboard (Phase 5.5):**
  - Real-time stats derived from saved projects: **Saved projects**, **Total requirements**, **Open questions / gaps** (deduplicated clarification questions), and **Checklist resolved** percentage.
   - Interactive **Recent briefs** list that opens the selected project directly.
- **Workspace navigation:**
  - **My Briefs** reads the same versioned localStorage store and supports search,
    project-type/status filters, opening, renaming, duplication and confirmed deletion.
  - **Settings** exposes the active theme, storage summary, existing JSON backup
    export/import and a confirmation-protected clear-all action.
  - The analysis workspace includes an explicit **Save Project** action that
    updates the existing localStorage record without creating duplicates.
- **Compact API status:** the Dashboard shows a small connected/unavailable
  indicator with expandable technical details and manual refresh; raw health
  JSON is not displayed in the main workspace.

---

## Running Locally (Windows PowerShell)

### Prerequisites
- Node.js ≥ 18
- Python ≥ 3.10

### Terminal 1 — Backend (port 8000)
```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

### Terminal 2 — Frontend (port 5173)
```powershell
cd frontend
npm run dev
```

Open **http://localhost:5173**. The Vite dev server proxies `/api` requests to FastAPI at `http://127.0.0.1:8000`.

---

## Testing Commands

```powershell
# Backend tests (Pytest)
cd backend
.\.venv\Scripts\python.exe -m pytest -q

# Frontend tests (Vitest + React Testing Library)
cd frontend
npm test

# Production build
cd frontend
npm run build
```

### Verified Test Results (Phase 5)
- **Backend:** 113 passed, 0 failed (`pytest`), including the 30-scenario input matrix, domain-neutral pipeline validation, online-grocery regression coverage, five unrelated-domain scenarios, and the online-learning platform suite.
- **Frontend:** 109 passed, 0 failed across 6 test suites (`vitest run`).
- **Production build:** Succeeded (`vite build`); Vite still reports the existing large PDF font chunk warning.
- **Live Chromium verification:** Compact API connected/offline states, explicit Save Project, My Briefs reopen, refresh persistence, PDF download, JSON backup export and zero browser console errors were verified. The simulated unavailable-backend state displayed `API offline` without crashing.

---

## Demonstration Scenarios

1. **Vague Design Request:** *"Make a modern, simple, user-friendly website."* → Flags subjective wording, marks design/scope sections `"To be confirmed"`, generates targeted questions.
2. **E-Commerce + Payments + Auth:** *"Develop an e-commerce website with online payments and user login."* → Surfaces payment gateway, SSL, refund policy, password recovery, and session security as **Potential dependencies (not confirmed)**.
3. **Approximate Budget & Deadline:** *"Create a website with a budget around ₹50,000."* → Keeps budget out of Confirmed sections and asks whether `₹50,000` is a firm cap or flexible estimate.
4. **Contradictory Responsibilities:** *"The client will provide all content. The developer must prepare all website content."* → Reclassifies conflicting requirements as `unclear`, flags an **Unresolved conflict**, and places the resolution question at `high` priority.
5. **Malformed Storage Recovery:** Corrupt JSON or records missing required fields in `localStorage` are rejected cleanly without crashing the React application.

---

## Storage and Privacy

- All saved projects live exclusively in the browser's `localStorage` under `briefready_projects_v1` (up to 25 projects per origin).
- No database, no user accounts, no external AI APIs, and no telemetry are used.
- JSON backups are user-controlled local files.
- Clearing browser site data permanently removes locally stored projects, and there is no automatic cross-device sync.

---

## Known Limitations

- Analysis is deterministic and rule-based (no semantic LLM understanding), so unusual phrasing or synonyms outside the rule tables can be missed.
- Potential dependencies and conflict rules are intentionally conservative heuristics — manual client confirmation is always required.
- PDF generation embeds **DejaVu Sans** (open-source Bitstream Vera / DejaVu license, see `frontend/src/assets/fonts/DEJAVU-LICENSE.txt`) lazily when exporting, so `₹`, `€`, `£`, typographic punctuation, and BMP Unicode render accurately while non-BMP characters (e.g., 4-byte emojis) are replaced with `?`.
- Starlette emits a minor deprecation warning during Pytest runs regarding `TestClient` / `httpx`.
- The workspace directory is not initialized as a Git repository.

---

## License

Project content © Team ARCHE.
