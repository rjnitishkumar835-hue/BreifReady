// Shared test fixtures: structurally valid Phase 3 workspace and project
// records shaped exactly like the FastAPI responses (Phase 2 + Phase 3).

const SECTION_KEYS = [
  ['overview', 'Project overview'],
  ['objectives', 'Project objectives'],
  ['scope', 'Project scope'],
  ['features', 'Confirmed features and functionality'],
  ['deliverables', 'Deliverables'],
  ['design', 'Design requirements'],
  ['technical', 'Technical requirements'],
  ['budget', 'Budget'],
  ['timeline', 'Timeline'],
  ['client_responsibilities', 'Client responsibilities'],
  ['developer_responsibilities', 'Developer responsibilities'],
  ['unresolved', 'Unresolved information'],
]

const CONFIRMED_SECTIONS = new Set(['overview', 'scope', 'features', 'budget', 'timeline', 'unresolved'])

const SECTION_ITEMS = {
  overview: [{ text: 'A website for our bakery', evidence: 'we need a website for our bakery' }],
  scope: [{ text: 'Home page and contact form', evidence: 'with a home page and contact form' }],
  features: [{ text: 'Contact form', evidence: 'contact form' }],
  budget: [{ text: 'budget around $2000', evidence: 'budget around $2000' }],
  timeline: [{ text: 'ready by March', evidence: 'ready by March' }],
  unresolved: [{ text: 'Vague wording: “modern”', evidence: 'We need a modern website' }],
}

/** A full, valid Phase 3 workspace response. */
export function makeWorkspace(overrides = {}) {
  const sections = SECTION_KEYS.map(([key, title]) => {
    const confirmed = CONFIRMED_SECTIONS.has(key)
    const items = confirmed ? (SECTION_ITEMS[key] ?? []) : []
    return {
      key,
      title,
      status: confirmed ? 'confirmed' : 'to_be_confirmed',
      display: confirmed ? items.map((item) => `• ${item.text}`).join('\n') : 'To be confirmed',
      items,
    }
  })

  return {
    analysis: {
      original_request: 'We need a modern website for our bakery with a home page and contact form. It should be user-friendly and ready by March, budget around $2000.',
      project_overview: {
        project_type: 'Website',
        project_type_evidence: 'We need a modern website',
        summary: 'A website for a bakery.',
      },
      extracted_requirements: [
        { category: 'budget_and_pricing', requirement: 'budget around $2000', evidence: 'budget around $2000' },
        { category: 'timeline', requirement: 'ready by March', evidence: 'ready by March' },
      ],
      vague_expressions: [
        { expression: 'modern', reason: '“Modern” is subjective — confirm style references.', evidence: 'We need a modern website' },
      ],
      unspecified_information: [
        { category: 'content_requirements', note: 'No content requirements were stated.', evidence: null },
      ],
      processing_status: {
        status: 'completed',
        requirements_extracted: 2,
        vague_expressions_found: 1,
        unspecified_categories: 1,
        warnings: [],
      },
    },
    brief: { sections },
    questions: [
      {
        id: 'vague:modern',
        priority: 'low',
        source: 'unclear',
        category: 'design_requirements',
        question: 'Could you share examples of websites you consider “modern”?',
        basis: '“Modern” is subjective — confirm style references and the visual direction expected.',
        evidence: 'We need a modern website',
      },
      {
        id: 'missing:content_requirements',
        priority: 'medium',
        source: 'missing',
        category: 'content_requirements',
        question: 'Who will provide the content (text, images, logos), and is it ready?',
        basis: 'No content requirements were stated.',
        evidence: null,
      },
    ],
    checklist: [
      { id: 'req:1', classification: 'confirmed', category: 'budget_and_pricing', text: 'budget around $2000', evidence: 'budget around $2000', reason: 'Explicitly stated and supported by original evidence.', status: 'pending' },
      { id: 'req:2', classification: 'confirmed', category: 'timeline', text: 'ready by March', evidence: 'ready by March', reason: 'Explicitly stated and supported by original evidence.', status: 'pending' },
      { id: 'req:3', classification: 'confirmed', category: 'responsibilities', text: 'contact form', evidence: 'contact form', reason: 'Explicitly stated and supported by original evidence.', status: 'pending' },
      { id: 'vague:modern', classification: 'unclear', category: 'design_requirements', text: 'Vague wording: “modern”', evidence: 'We need a modern website', reason: '“Modern” is subjective — confirm style references.', status: 'pending' },
      { id: 'missing:content_requirements', classification: 'missing', category: 'content_requirements', text: 'No content requirements were stated.', evidence: null, reason: 'Not supplied in the request.', status: 'pending' },
    ],
    ...overrides,
  }
}

/** A valid stored project record. */
export function makeProject(id, name, overrides = {}) {
  return {
    id,
    name,
    originalRequest: 'We need a modern website for our bakery with a home page and contact form.',
    workspace: makeWorkspace(),
    questionEdits: {},
    checklistStatuses: {},
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  }
}
