// Storage service tests: project management, validation, quota handling,
// import safety (Phase 4) — plus the Phase 4.1 persistence guarantees.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeProject, makeWorkspace } from '../test/fixtures'

// Fresh module per test so the memoised availability probe is reset.
let storage
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  storage = await import('../services/storage.js')
})

function readRaw() {
  return window.localStorage.getItem(storage.STORAGE_KEY)
}

function writeRaw(value) {
  window.localStorage.setItem(storage.STORAGE_KEY, value)
}

function patchSetItem(impl) {
  const original = Storage.prototype.setItem
  Storage.prototype.setItem = impl
  return () => {
    Storage.prototype.setItem = original
  }
}

function quotaError() {
  const error = new Error('quota exceeded (simulated)')
  error.name = 'QuotaExceededError'
  return error
}

describe('saveProject / loadActiveProject (Phase 4.1 core)', () => {
  it('round-trips a valid project and refreshes updatedAt', () => {
    const project = makeProject('prj_1', 'Bakery site')
    const result = storage.saveProject(project)
    expect(result.ok).toBe(true)
    expect(result.project.createdAt).toBe(project.createdAt)
    expect(Date.parse(result.project.updatedAt)).toBeGreaterThanOrEqual(Date.parse(project.updatedAt))

    const loaded = storage.loadActiveProject()
    expect(loaded.id).toBe('prj_1')
    expect(loaded.name).toBe('Bakery site')
    expect(loaded.workspace.brief.sections).toHaveLength(12)
  })

  it('refuses an invalid record and leaves existing data untouched', () => {
    storage.saveProject(makeProject('prj_keep', 'Keep me'))
    const before = readRaw()

    const result = storage.saveProject({ id: 'prj_bad', name: 'Bad' }) // no workspace
    expect(result.ok).toBe(false)
    expect(result.code).toBe('invalid')
    expect(readRaw()).toBe(before)
    expect(storage.loadProjects()).toHaveLength(1)
  })

  it('returns a structured error (never throws) when storage is unavailable', async () => {
    const restore = patchSetItem(() => {
      throw new Error('SecurityError: blocked')
    })
    try {
      vi.resetModules()
      const fresh = await import('../services/storage.js') // probe fails → unavailable
      const result = fresh.saveProject(makeProject('prj_x', 'X'))
      expect(result.ok).toBe(false)
      expect(result.code).toBe('unavailable')
      expect(result.message).toMatch(/unavailable/i)
    } finally {
      restore()
    }
  })

  it('maps quota failures to a quota message without crashing', () => {
    expect(storage.isStorageAvailable()).toBe(true) // cache the probe first
    const restore = patchSetItem(() => {
      throw quotaError()
    })
    try {
      const result = storage.saveProject(makeProject('prj_q', 'Quota'))
      expect(result.ok).toBe(false)
      expect(result.code).toBe('quota')
      expect(result.message).toMatch(/storage is full/i)
    } finally {
      restore()
    }
  })
})

describe('reading malformed or foreign data', () => {
  it('treats corrupt JSON as empty and never rewrites it on read', () => {
    writeRaw('{definitely not json')
    expect(storage.loadProjects()).toEqual([])
    expect(storage.loadActiveProject()).toBeNull()
    expect(readRaw()).toBe('{definitely not json')
  })

  it('ignores a foreign schema version without destroying it', () => {
    writeRaw(JSON.stringify({ version: 99, projects: [makeProject('prj_old', 'Old')] }))
    expect(storage.loadProjects()).toEqual([])
    expect(JSON.parse(readRaw()).version).toBe(99)
  })

  it('drops invalid entries inside an otherwise valid envelope', () => {
    writeRaw(
      JSON.stringify({
        version: storage.STORAGE_VERSION,
        activeProjectId: 'prj_ok',
        projects: [makeProject('prj_ok', 'OK'), { id: 'prj_broken' }, 'not-an-object'],
      }),
    )
    const projects = storage.loadProjects()
    expect(projects).toHaveLength(1)
    expect(projects[0].id).toBe('prj_ok')
  })

  it('falls back to the newest project when the active pointer is stale', () => {
    writeRaw(
      JSON.stringify({
        version: storage.STORAGE_VERSION,
        activeProjectId: 'prj_deleted',
        projects: [
          makeProject('prj_a', 'A', { updatedAt: '2026-12-01T00:00:00.000Z' }),
          makeProject('prj_b', 'B', { updatedAt: '2026-12-02T00:00:00.000Z' }),
        ],
      }),
    )
    expect(storage.loadActiveProject().id).toBe('prj_b')
  })
})

describe('openProject', () => {
  it('returns the project and marks it active', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    storage.saveProject(makeProject('prj_2', 'Two'))
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_2')

    const result = storage.openProject('prj_1')
    expect(result.ok).toBe(true)
    expect(result.project.name).toBe('One')
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_1')
  })

  it('reports a missing project instead of throwing', () => {
    const result = storage.openProject('prj_ghost')
    expect(result.ok).toBe(false)
    expect(result.code).toBe('not_found')
  })
})

describe('renameProject', () => {
  it('renames only the target project and keeps the active pointer', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    storage.saveProject(makeProject('prj_2', 'Two'))
    const result = storage.renameProject('prj_1', 'One renamed')
    expect(result.ok).toBe(true)

    const projects = storage.loadProjects()
    expect(projects.find((p) => p.id === 'prj_1').name).toBe('One renamed')
    expect(projects.find((p) => p.id === 'prj_2').name).toBe('Two')
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_2')
  })

  it('rejects empty and oversized names', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    expect(storage.renameProject('prj_1', '   ').ok).toBe(false)
    expect(storage.renameProject('prj_1', 'x'.repeat(81)).ok).toBe(false)
    expect(storage.loadProjects()[0].name).toBe('One')
  })

  it('reports unknown ids', () => {
    expect(storage.renameProject('prj_ghost', 'Name').code).toBe('not_found')
  })
})

describe('clearProjects', () => {
  it('clears all projects and the active pointer', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    storage.saveProject(makeProject('prj_2', 'Two'))

    const result = storage.clearProjects()

    expect(result).toMatchObject({ ok: true, deleted: 2 })
    expect(storage.loadProjects()).toEqual([])
    expect(storage.loadActiveProject()).toBeNull()
    expect(JSON.parse(readRaw())).toMatchObject({ version: storage.STORAGE_VERSION, projects: [], activeProjectId: null })
  })
})

describe('deleteProject', () => {
  it('deletes only the selected project', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    storage.saveProject(makeProject('prj_2', 'Two'))
    storage.saveProject(makeProject('prj_3', 'Three'))

    const result = storage.deleteProject('prj_2')
    expect(result.ok).toBe(true)
    const ids = storage.loadProjects().map((p) => p.id)
    expect(ids).toEqual(expect.arrayContaining(['prj_1', 'prj_3']))
    expect(ids).not.toContain('prj_2')
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_3')
  })

  it('moves the active pointer when the active project is deleted', () => {
    storage.saveProject(makeProject('prj_1', 'One', { updatedAt: '2026-12-01T00:00:00.000Z' }))
    storage.saveProject(makeProject('prj_2', 'Two', { updatedAt: '2026-12-02T00:00:00.000Z' }))
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_2')

    const result = storage.deleteProject('prj_2')
    expect(result.activeProjectId).toBe('prj_1')
    expect(storage.loadActiveProject().id).toBe('prj_1')
  })

  it('clears the active pointer when the last project is deleted', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    const result = storage.deleteProject('prj_1')
    expect(result.ok).toBe(true)
    expect(result.activeProjectId).toBeNull()
    expect(storage.loadProjects()).toEqual([])
    expect(storage.loadActiveProject()).toBeNull()
  })

  it('leaves all data intact when the delete write fails', () => {
    storage.saveProject(makeProject('prj_1', 'One'))
    storage.saveProject(makeProject('prj_2', 'Two'))
    const before = readRaw()

    expect(storage.isStorageAvailable()).toBe(true)
    const restore = patchSetItem(() => {
      throw quotaError()
    })
    try {
      const result = storage.deleteProject('prj_1')
      expect(result.ok).toBe(false)
      expect(result.code).toBe('quota')
    } finally {
      restore()
    }
    expect(readRaw()).toBe(before)
    expect(storage.loadProjects()).toHaveLength(2)
  })

  it('reports unknown ids', () => {
    expect(storage.deleteProject('prj_ghost').code).toBe('not_found')
  })
})

describe('25-project limit', () => {
  it('keeps the newest projects when the cap is exceeded', () => {
    // Seed a full store directly: saveProject always refreshes updatedAt to
    // "now", so sequential saves could share a millisecond and tie. Distinct
    // stored timestamps make the eviction deterministic (oldest first).
    const seeded = Array.from({ length: 25 }, (_, i) => {
      const day = String(i + 1).padStart(2, '0')
      return makeProject(`prj_${day}`, `Project ${i + 1}`, {
        createdAt: `2026-11-${day}T00:00:00.000Z`,
        updatedAt: `2026-11-${day}T00:00:00.000Z`,
      })
    })
    writeRaw(
      JSON.stringify({
        version: storage.STORAGE_VERSION,
        activeProjectId: 'prj_25',
        projects: seeded,
      }),
    )
    expect(storage.loadProjects()).toHaveLength(25)

    const result = storage.saveProject(
      makeProject('prj_new', 'Newcomer', { updatedAt: '2026-12-02T00:00:00.000Z' }),
    )
    expect(result.ok).toBe(true) // at the cap it evicts silently — never errors

    const projects = storage.loadProjects()
    expect(projects).toHaveLength(25)
    expect(projects.map((p) => p.id)).toContain('prj_new')
    expect(projects.map((p) => p.id)).not.toContain('prj_01') // oldest dropped
    expect(storage.MAX_PROJECTS).toBe(25)
  })
})

describe('planImport (preview — writes nothing)', () => {
  const existing = [
    makeProject('prj_1', 'Existing one'),
    makeProject('prj_2', 'Existing two'),
  ]

  it('accepts new projects and counts duplicates, renames, invalid and overflow', () => {
    const incoming = [
      makeProject('prj_3', 'Fresh'),
      makeProject('prj_1', 'Duplicate id'), // same id as existing → skipped
      makeProject('prj_4', 'Existing one'), // name conflict → renamed
      { id: 'prj_broken' }, // invalid → skipped
      makeProject('prj_3', 'Fresh again'), // duplicate id within the file → skipped
    ]
    const before = readRaw()
    const plan = storage.planImport(existing, incoming)

    expect(plan.accepted.map((p) => p.id)).toEqual(['prj_3', 'prj_4'])
    expect(plan.duplicates).toBe(2)
    expect(plan.renamed).toBe(1)
    expect(plan.invalid).toBe(1)
    expect(plan.overflow).toBe(0)
    expect(plan.accepted.find((p) => p.id === 'prj_4').name).toBe('Existing one (imported)')
    expect(readRaw()).toBe(before) // preview never writes
  })

  it('caps accepted projects at the limit, keeping the newest incoming', () => {
    const full = Array.from({ length: 25 }, (_, i) =>
      makeProject(`prj_e${i}`, `Existing ${i}`),
    )
    const incoming = [
      makeProject('prj_i1', 'Incoming old', { updatedAt: '2026-01-01T00:00:00.000Z' }),
      makeProject('prj_i2', 'Incoming new', { updatedAt: '2026-06-01T00:00:00.000Z' }),
    ]
    const plan = storage.planImport(full, incoming)
    expect(plan.accepted).toHaveLength(0)
    expect(plan.overflow).toBe(2)
  })
})

describe('importProjects (atomic merge)', () => {
  it('imports new projects without touching existing ones', () => {
    storage.saveProject(makeProject('prj_1', 'Existing'))
    const existingRaw = JSON.parse(readRaw())

    const result = storage.importProjects([
      makeProject('prj_2', 'Imported A'),
      makeProject('prj_3', 'Imported B'),
    ])
    expect(result.ok).toBe(true)
    expect(result.imported).toBe(2)
    expect(result.total).toBe(3)

    const store = JSON.parse(readRaw())
    const kept = store.projects.find((p) => p.id === 'prj_1')
    expect(kept.name).toBe('Existing')
    expect(kept.workspace).toEqual(existingRaw.projects[0].workspace)
  })

  it('never overwrites a project with the same id', () => {
    storage.saveProject(makeProject('prj_1', 'Original name'))
    const result = storage.importProjects([
      makeProject('prj_1', 'Attacker rename', { originalRequest: 'different' }),
    ])
    expect(result.ok).toBe(true)
    expect(result.imported).toBe(0)
    expect(result.duplicates).toBe(1)
    expect(storage.loadProjects()[0].name).toBe('Original name')
  })

  it('renames conflicting project names instead of overwriting', () => {
    storage.saveProject(makeProject('prj_1', 'Same name'))
    const result = storage.importProjects([makeProject('prj_2', 'Same name')])
    expect(result.renamed).toBe(1)
    const names = storage.loadProjects().map((p) => p.name)
    expect(names).toContain('Same name')
    expect(names).toContain('Same name (imported)')
  })

  it('keeps the current active project after an import', () => {
    storage.saveProject(makeProject('prj_1', 'Active one'))
    storage.saveProject(makeProject('prj_2', 'Active two'))
    storage.importProjects([makeProject('prj_3', 'Imported')])
    expect(JSON.parse(readRaw()).activeProjectId).toBe('prj_2')
  })

  it('leaves existing data untouched when the import write fails', () => {
    storage.saveProject(makeProject('prj_1', 'Existing'))
    const before = readRaw()

    expect(storage.isStorageAvailable()).toBe(true)
    const restore = patchSetItem(() => {
      throw quotaError()
    })
    try {
      const result = storage.importProjects([makeProject('prj_2', 'New')])
      expect(result.ok).toBe(false)
      expect(result.code).toBe('quota')
    } finally {
      restore()
    }
    expect(readRaw()).toBe(before)
    expect(storage.loadProjects()).toHaveLength(1)
  })

  it('rejects an empty import list', () => {
    expect(storage.importProjects([]).ok).toBe(false)
    expect(storage.importProjects(null).ok).toBe(false)
  })

  it('enforces the 25-project limit on import', () => {
    for (let i = 1; i <= 25; i += 1) {
      storage.saveProject(makeProject(`prj_${i}`, `P${i}`))
    }
    const result = storage.importProjects([
      makeProject('prj_new1', 'New 1'),
      makeProject('prj_new2', 'New 2'),
    ])
    expect(result.ok).toBe(true)
    expect(result.imported).toBe(0)
    expect(result.overflow).toBe(2)
    expect(storage.loadProjects()).toHaveLength(25)
  })
})

describe('applyChecklistStatuses', () => {
  it('applies valid persisted statuses and ignores everything else', () => {
    const checklist = makeWorkspace().checklist
    const applied = storage.applyChecklistStatuses(checklist, {
      'req:1': 'completed',
      'req:2': 'bogus-status', // invalid → ignored
      'ghost:id': 'reviewed', // unknown id → ignored
    })
    expect(applied[0].status).toBe('completed')
    expect(applied[1].status).toBe('pending')
    expect(applied).toHaveLength(checklist.length)
  })

  it('is defensive about non-array input', () => {
    expect(storage.applyChecklistStatuses(null, {})).toEqual([])
  })
})

describe('isValidProject / isValidWorkspace', () => {
  it('rejects records with missing or wrongly typed fields', () => {
    expect(storage.isValidProject(null)).toBe(false)
    expect(storage.isValidProject('nope')).toBe(false)
    expect(storage.isValidProject({ ...makeProject('p', 'N'), id: '' })).toBe(false)
    expect(storage.isValidProject({ ...makeProject('p', 'N'), originalRequest: '' })).toBe(false)
    expect(storage.isValidProject({ ...makeProject('p', 'N'), createdAt: 42 })).toBe(false)
    expect(storage.isValidProject(makeProject('p', 'N'))).toBe(true)
  })

  it('requires every workspace collection to be an array', () => {
    const good = makeWorkspace()
    expect(storage.isValidWorkspace(good)).toBe(true)
    expect(storage.isValidWorkspace({ ...good, questions: 'nope' })).toBe(false)
    expect(storage.isValidWorkspace({ ...good, brief: {} })).toBe(false)
    expect(storage.isValidWorkspace(null)).toBe(false)
  })

  it('rejects records missing fields the renderers dereference', () => {
    // A hand-edited or foreign record without these would crash the app at
    // render time (processing_status.status is read unconditionally), so
    // validation must reject it instead.
    const good = makeWorkspace()
    expect(storage.isValidWorkspace(good)).toBe(true)

    const withoutStatus = {
      ...good,
      analysis: { ...good.analysis },
    }
    delete withoutStatus.analysis.processing_status
    expect(storage.isValidWorkspace(withoutStatus)).toBe(false)

    expect(
      storage.isValidWorkspace({ ...good, analysis: { ...good.analysis, original_request: 7 } }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({ ...good, analysis: { ...good.analysis, project_overview: null } }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, processing_status: { status: 'completed' } }, // no warnings array
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        brief: { sections: [{ key: 'a', title: 'A', status: 'confirmed' }] }, // no items array
      }),
    ).toBe(false)
    expect(storage.isValidWorkspace({ ...good, checklist: [{ id: 'x' }] })).toBe(false) // no text
  })

  it('rejects malformed nested arrays and missing item fields in analysis, brief, questions and checklist', () => {
    const good = makeWorkspace()
    expect(storage.isValidWorkspace(good)).toBe(true)

    // processing_status.status invalid or missing
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, processing_status: { warnings: [] } },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, processing_status: { status: 'unknown', warnings: [] } },
      }),
    ).toBe(false)

    // project_overview missing summary
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, project_overview: { project_type: 'Website' } },
      }),
    ).toBe(false)

    // null or malformed entries inside analysis arrays (would throw on item.category / item.expression)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, extracted_requirements: [null] },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, extracted_requirements: [{ category: 'timeline' }] },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, vague_expressions: [null] },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, unspecified_information: [{ category: 'budget_and_pricing' }] },
      }),
    ).toBe(false)

    // malformed brief section item or missing section key/title/status
    expect(
      storage.isValidWorkspace({
        ...good,
        brief: { sections: [{ key: 'a', title: 'A', status: 'confirmed', items: [null] }] },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        brief: { sections: [{ key: 'a', items: [] }] },
      }),
    ).toBe(false)

    // malformed question or checklist entry
    expect(storage.isValidWorkspace({ ...good, questions: [{ id: 'q1' }] })).toBe(false)
    expect(storage.isValidWorkspace({ ...good, checklist: [{ text: 'missing id' }] })).toBe(false)

    // arrays masquerading as plain objects
    expect(storage.isValidWorkspace([])).toBe(false)
    expect(storage.isValidProject({ ...makeProject('p', 'N'), questionEdits: [] })).toBe(false)
    expect(storage.isValidProject({ ...makeProject('p', 'N'), checklistStatuses: [] })).toBe(false)
  })

  it('keeps Phase 4 records without conflicts/dependencies valid and rejects malformed Phase 5 fields', () => {
    const good = makeWorkspace()
    expect(storage.isValidWorkspace(good)).toBe(true) // no conflicts/dependencies keys

    // Valid Phase 5 fields pass
    const withP5 = {
      ...good,
      analysis: {
        ...good.analysis,
        dependencies: [
          {
            id: 'dep:payment-gateway',
            category: 'features_and_functionality',
            trigger: 'checkout',
            dependency: 'Payment gateway account',
            reason: 'Requires merchant setup.',
            evidence: 'We need a modern website',
            priority: 'high',
            classification: 'potential_dependency',
          },
        ],
        conflicts: [
          {
            id: 'conflict:deadline-urgency',
            category: 'deadline',
            statement_a: 'ASAP',
            statement_b: 'no urgency',
            evidence_a: 'We need it ASAP',
            evidence_b: 'there is no urgency',
            explanation: 'Urgent vs relaxed deadline.',
            resolution_question: 'Which applies?',
            priority: 'high',
            classification: 'unresolved_conflict',
          },
        ],
      },
    }
    expect(storage.isValidWorkspace(withP5)).toBe(true)

    // Malformed optional arrays fail cleanly
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, dependencies: 'not-an-array' },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, dependencies: [{ id: 'd1' }] },
      }),
    ).toBe(false)
    expect(
      storage.isValidWorkspace({
        ...good,
        analysis: { ...good.analysis, conflicts: [{ id: 'c1', statement_a: 'a' }] },
      }),
    ).toBe(false)
  })
})

describe('computeDashboardStats', () => {
  it('derives accurate counts from saved projects without double-counting', () => {
    const p1 = makeProject('prj_1', 'One', { checklistStatuses: { 'req:1': 'completed', 'req:2': 'reviewed' } })
    const p2 = makeProject('prj_2', 'Two')
    const stats = storage.computeDashboardStats([p1, p2])

    expect(stats.totalProjects).toBe(2)
    expect(stats.totalRequirements).toBe(4) // 2 per fixture
    expect(stats.openQuestions).toBe(4) // 2 per fixture
    expect(stats.checklistTotal).toBe(10) // 5 per fixture
    expect(stats.checklistResolved).toBe(2)
    expect(stats.checklistPercent).toBe(20)
  })

  it('returns zeroes for empty or invalid input', () => {
    expect(storage.computeDashboardStats([])).toEqual({
      totalProjects: 0,
      totalRequirements: 0,
      openQuestions: 0,
      checklistTotal: 0,
      checklistResolved: 0,
      checklistPercent: 0,
    })
  })
})
