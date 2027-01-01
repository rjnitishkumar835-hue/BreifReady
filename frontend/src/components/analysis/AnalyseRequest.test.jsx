// AnalyseRequest container tests (Phase 4): restore on load, project
// switching without losing unsaved edits, submission guards, error paths,
// delete/import dialogs, JSON backup integration and PDF export — with the
// backend and the PDF engine mocked (both have dedicated suites elsewhere).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import AnalyseRequest from './AnalyseRequest'
import { generateBrief, updateChecklist } from '../../services/api'
import { downloadProjectPdf } from '../../services/pdf'
import { loadProjects, STORAGE_KEY, STORAGE_VERSION } from '../../services/storage'
import { buildBackup } from '../../services/backup'
import { makeProject, makeWorkspace } from '../../test/fixtures'

vi.mock('../../services/api', () => ({ generateBrief: vi.fn(), updateChecklist: vi.fn() }))
vi.mock('../../services/pdf', () => ({ downloadProjectPdf: vi.fn() }))

// jsdom has no object-URL support; the JSON export needs these.
URL.createObjectURL = vi.fn(() => 'blob:briefready-mock')
URL.revokeObjectURL = vi.fn()

function seedStore(projects, activeId = projects[0]?.id ?? null) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: STORAGE_VERSION, activeProjectId: activeId, projects }),
  )
}

const typeRequest = (text) =>
  fireEvent.change(screen.getByLabelText('Client project request'), { target: { value: text } })

const submit = () =>
  fireEvent.click(screen.getByRole('button', { name: /Analyse request|Analysing/ }))

beforeEach(() => {
  generateBrief.mockReset()
  updateChecklist.mockReset()
  downloadProjectPdf.mockReset()
  generateBrief.mockResolvedValue(makeWorkspace())
  updateChecklist.mockResolvedValue(makeWorkspace())
  downloadProjectPdf.mockResolvedValue({
    pages: 3,
    filename: 'BriefReady_bakery-site_Brief_2026-12-31.pdf',
  })
})

describe('startup and restore', () => {
  it('starts empty when nothing is stored', () => {
    render(<AnalyseRequest />)
    expect(screen.getByText('No saved project yet')).toBeInTheDocument()
    expect(screen.getByText('No saved projects yet')).toBeInTheDocument() // panel empty state
    expect(screen.getByText(/0 of 25 slots used/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New project' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeDisabled()
  })

  it('restores the active project on mount (refresh restore)', () => {
    const bakery = makeProject('prj_1', 'Bakery site')
    seedStore([bakery, makeProject('prj_2', 'Law firm brochure')])
    render(<AnalyseRequest />)

    expect(document.getElementById('project-name')).toHaveValue('Bakery site')
    expect(screen.getByLabelText('Client project request')).toHaveValue(bakery.originalRequest)
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    expect(screen.getByRole('tab', { name: /^Analysis/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText(/2 of 25 slots used/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open project Bakery site' })).toBeInTheDocument()
  })

  it('restores persisted question edits and checklist statuses', () => {
    seedStore([
      makeProject('prj_1', 'Bakery site', {
        questionEdits: { 'vague:modern': 'Please share three example sites you like.' },
        checklistStatuses: { 'req:1': 'completed' },
      }),
    ])
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('tab', { name: /Requirements Checklist/ }))
    const group = screen.getByRole('group', { name: 'Status for budget around $2000' })
    expect(within(group).getByRole('button', { name: 'Completed' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'Pending' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    fireEvent.click(screen.getByRole('tab', { name: /Client Questions/ }))
    expect(screen.getByText('Please share three example sites you like.')).toBeInTheDocument()
    expect(screen.getByText('Edited')).toBeInTheDocument()
  })

  it('ignores malformed stored records without crashing and falls back to valid projects', () => {
    const valid = makeProject('prj_valid', 'Valid bakery site')
    const missingStatus = makeProject('prj_broken', 'Broken record')
    delete missingStatus.workspace.analysis.processing_status

    seedStore([missingStatus, valid], 'prj_broken')
    render(<AnalyseRequest />)

    // Broken active record is dropped cleanly; valid project renders instead.
    expect(document.getElementById('project-name')).toHaveValue('Valid bakery site')
    expect(screen.getByRole('tab', { name: /^Analysis/ })).toBeInTheDocument()
    expect(screen.getByText(/1 of 25 slots used/)).toBeInTheDocument()
  })

  it('renders the empty state instead of crashing when only malformed or corrupt data is stored', () => {
    const missingOverview = makeProject('prj_no_overview', 'No overview')
    delete missingOverview.workspace.analysis.project_overview

    seedStore([missingOverview], 'prj_no_overview')
    const { unmount } = render(<AnalyseRequest />)
    expect(screen.getByText('No saved project yet')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    unmount()

    window.localStorage.setItem(STORAGE_KEY, '{not valid json')
    render(<AnalyseRequest />)
    expect(screen.getByText('No saved project yet')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('renders unresolved conflicts and potential dependencies when present', () => {
    const project = makeProject('prj_p5', 'E-commerce project')
    project.workspace.analysis.conflicts = [
      {
        id: 'conflict:content-responsibility',
        category: 'responsibilities',
        statement_a: 'client will provide all content',
        statement_b: 'developer must prepare all content',
        evidence_a: 'The client will provide all content',
        evidence_b: 'The developer must prepare all content',
        explanation: 'Both sides are assigned content.',
        resolution_question: 'Who will provide the content?',
        priority: 'high',
        classification: 'unresolved_conflict',
      },
    ]
    project.workspace.analysis.dependencies = [
      {
        id: 'dep:payment-gateway',
        category: 'features_and_functionality',
        trigger: 'online payments',
        dependency: 'Payment gateway account',
        reason: 'Merchant account details are required.',
        evidence: 'Accept online payments',
        priority: 'high',
        classification: 'potential_dependency',
      },
    ]

    seedStore([project], 'prj_p5')
    render(<AnalyseRequest />)

    expect(screen.getByRole('heading', { name: 'Unresolved conflicts' })).toBeInTheDocument()
    expect(screen.getByText('Both sides are assigned content.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Potential dependencies' })).toBeInTheDocument()
    expect(screen.getByText('Payment gateway account')).toBeInTheDocument()
    expect(screen.getByText(/never confirmed requirements/i)).toBeInTheDocument()
  })
})

describe('workspace tabs (Phase 1–3 regression)', () => {
  it('keeps exactly four tabs and switches between them', () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)

    expect(screen.getAllByRole('tab')).toHaveLength(4)
    expect(screen.getByRole('tab', { name: /^Analysis/ })).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByRole('tab', { name: /Project Brief/ }))
    expect(screen.getByRole('tab', { name: /Project Brief/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: /^Analysis/ })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('heading', { name: /Project objectives/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Client Questions/ }))
    expect(screen.getAllByText('Why we ask:')).toHaveLength(2)

    fireEvent.click(screen.getByRole('tab', { name: /Requirements Checklist/ }))
    expect(screen.getByRole('group', { name: 'Status for ready by March' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /^Analysis/ }))
    expect(screen.getByRole('heading', { name: 'Extracted requirements' })).toBeInTheDocument()
  })
})

describe('analysis submission', () => {
  it('prevents duplicate submissions while a request is running', async () => {
    render(<AnalyseRequest />)
    typeRequest('We need a website for our bakery.')

    let resolveGenerate
    generateBrief.mockReturnValue(new Promise((resolve) => { resolveGenerate = resolve }))

    const button = screen.getByRole('button', { name: 'Analyse request' })
    fireEvent.click(button)
    fireEvent.click(button)

    expect(generateBrief).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /Analysing/ })).toBeDisabled()

    resolveGenerate(makeWorkspace())
    expect(await screen.findByRole('tablist')).toBeInTheDocument()
    expect(loadProjects()).toHaveLength(1)
    expect(document.getElementById('project-name')).toHaveValue('We need a website for our bakery')
  })

  it('uses the backend-generated project title for the project name and saved record', async () => {
    render(<AnalyseRequest />)
    const workspace = makeWorkspace()
    workspace.analysis.project_overview.project_title = 'Bakery Website'
    generateBrief.mockResolvedValueOnce(workspace)

    typeRequest('We need a website for our bakery with a contact form.')
    submit()

    expect(await screen.findByRole('tablist')).toBeInTheDocument()
    expect(document.getElementById('project-name')).toHaveValue('Bakery Website')
    expect(loadProjects()[0].name).toBe('Bakery Website')
  })

  it('reports an unreachable backend and recovers on retry', async () => {
    render(<AnalyseRequest />)
    typeRequest('We need a site.')
    generateBrief.mockRejectedValueOnce(new Error('Backend is unreachable — is it running?'))

    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Backend is unreachable — is it running?',
    )
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(loadProjects()).toEqual([])

    submit() // second attempt uses the default successful response
    expect(await screen.findByRole('tablist')).toBeInTheDocument()
    expect(loadProjects()).toHaveLength(1)
  })

  it('rejects an invalid backend response without saving anything', async () => {
    render(<AnalyseRequest />)
    typeRequest('We need a site.')
    generateBrief.mockResolvedValueOnce({ totally: 'wrong shape' })

    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(/unexpected response/)
    expect(loadProjects()).toHaveLength(0)
    // The typed request is never lost — and a retry succeeds.
    expect(screen.getByLabelText('Client project request')).toHaveValue('We need a site.')
    submit()
    expect(await screen.findByRole('tablist')).toBeInTheDocument()
    expect(loadProjects()).toHaveLength(1)
  })

  it('surfaces a storage quota failure without losing the request', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)

    const originalSetItem = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      const error = new Error('quota exceeded (simulated)')
      error.name = 'QuotaExceededError'
      throw error
    }
    try {
      typeRequest('We need an online shop with a product catalogue and checkout.')
      submit()
      expect(await screen.findByRole('tablist')).toBeInTheDocument()
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/storage is full/i)
      expect(loadProjects()).toHaveLength(1) // the stored project is untouched
    } finally {
      Storage.prototype.setItem = originalSetItem
    }
  })
})

describe('project switching', () => {
  it('switches projects without losing unsaved edits', () => {
    seedStore([
      makeProject('prj_1', 'Bakery site'),
      makeProject('prj_2', 'Law firm brochure', {
        originalRequest: 'We need a brochure site with four pages.',
      }),
    ])
    render(<AnalyseRequest />)
    expect(document.getElementById('project-name')).toHaveValue('Bakery site')

    // Start an edit on prj_1 — its debounced save is still pending.
    fireEvent.click(screen.getByRole('tab', { name: /Client Questions/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText('Edit question 1'), {
      target: { value: 'Edited while switching' },
    })

    // Switch before the 250 ms debounce fires.
    fireEvent.click(screen.getByRole('button', { name: 'Open project Law firm brochure' }))

    // The pending edit was flushed to prj_1 — nothing is lost.
    const stored = loadProjects().find((project) => project.id === 'prj_1')
    expect(stored.questionEdits['vague:modern']).toBe('Edited while switching')

    // The workspace now shows prj_2 from scratch, back on the Analysis tab.
    expect(document.getElementById('project-name')).toHaveValue('Law firm brochure')
    expect(screen.getByLabelText('Client project request')).toHaveValue(
      'We need a brochure site with four pages.',
    )
    expect(screen.getByRole('tab', { name: /^Analysis/ })).toHaveAttribute('aria-selected', 'true')

    // Re-opening prj_1 restores the edited question text.
    fireEvent.click(screen.getByRole('button', { name: 'Open project Bakery site' }))
    fireEvent.click(screen.getByRole('tab', { name: /Client Questions/ }))
    expect(screen.getByText('Edited while switching')).toBeInTheDocument()
  })

  it('starts a fresh project from the panel button', () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)
    expect(document.getElementById('project-name')).toHaveValue('Bakery site')

    fireEvent.click(screen.getByRole('button', { name: 'New project' }))
    expect(screen.getByText('Workspace closed')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Client project request')).toHaveValue('')
    expect(screen.getByText('Bakery site')).toBeInTheDocument() // still listed
    expect(loadProjects()).toHaveLength(1) // storage untouched
  })

  it('starts a fresh project from the dashboard New Brief event', () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)
    expect(document.getElementById('project-name')).toHaveValue('Bakery site')

    act(() => {
      window.dispatchEvent(new CustomEvent('briefready:new-project'))
    })
    expect(screen.getByText('Workspace closed')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(loadProjects()).toHaveLength(1)
  })
})

describe('deleting projects', () => {
  it('opens an accessible confirmation dialog that Escape cancels', async () => {
    seedStore([makeProject('prj_1', 'Bakery site'), makeProject('prj_2', 'Law firm brochure')])
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete project Law firm brochure' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-labelledby', 'confirm-dialog-title')
    expect(dialog).toHaveTextContent('Delete “Law firm brochure”?')
    // Destructive dialogs focus the safe choice first…
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Keep it' }))
    // …and Tab is trapped inside.
    fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: 'Delete project' }),
    )

    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(loadProjects()).toHaveLength(2)
  })

  it('deletes only the selected project after confirmation', async () => {
    seedStore([makeProject('prj_1', 'Bakery site'), makeProject('prj_2', 'Law firm brochure')])
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete project Law firm brochure' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(loadProjects().map((project) => project.id)).toEqual(['prj_1'])
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).activeProjectId).toBe('prj_1')
    expect(document.getElementById('project-name')).toHaveValue('Bakery site') // active unchanged
    expect(await screen.findByText(/Deleted/)).toBeInTheDocument()
  })

  it('falls back when the active project is deleted, then shows the empty state', async () => {
    seedStore([makeProject('prj_1', 'Bakery site'), makeProject('prj_2', 'Law firm brochure')])
    render(<AnalyseRequest />)

    // Delete the ACTIVE project → the other one opens automatically.
    fireEvent.click(screen.getByRole('button', { name: 'Delete project Bakery site' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }))
    expect(loadProjects().map((project) => project.id)).toEqual(['prj_2'])
    expect(document.getElementById('project-name')).toHaveValue('Law firm brochure')
    expect(screen.getByText('Active')).toBeInTheDocument()

    // Delete the last project → professional empty state everywhere.
    fireEvent.click(screen.getByRole('button', { name: 'Delete project Law firm brochure' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }))
    expect(loadProjects()).toEqual([])
    expect(screen.getByText('No saved projects yet')).toBeInTheDocument()
    expect(screen.getByText('No saved project yet')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.queryByText('Active')).not.toBeInTheDocument()
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).activeProjectId).toBeNull()
  })
})

describe('JSON backup', () => {
  it('exports a dated backup of every project', async () => {
    seedStore([makeProject('prj_1', 'Bakery site'), makeProject('prj_2', 'Law firm brochure')])
    const downloads = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      downloads.push(this.download)
    })
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))
    expect(
      await screen.findByText(/Exported 2 projects to BriefReady_Backup_\d{4}-\d{2}-\d{2}\.json/),
    ).toBeInTheDocument()
    expect(downloads).toHaveLength(1)
    expect(downloads[0]).toMatch(/^BriefReady_Backup_\d{4}-\d{2}-\d{2}\.json$/)
  })

  it('previews an import with exact counts, then merges with a summary', async () => {
    seedStore([makeProject('prj_1', 'Bakery site'), makeProject('prj_2', 'Law firm brochure')])
    const backup = buildBackup([
      makeProject('prj_1', 'Bakery site'), // duplicate id → skipped
      makeProject('prj_9', 'Law firm brochure'), // name conflict → renamed
      makeProject('prj_10', 'Fresh project'), // new → imported
    ])
    render(<AnalyseRequest />)

    fireEvent.change(screen.getByLabelText('Import projects from a JSON backup file'), {
      target: {
        files: [new File([JSON.stringify(backup)], 'BriefReady_Backup_2026-12-31.json', { type: 'application/json' })],
      },
    })

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('2 new projects will be added')
    expect(dialog).toHaveTextContent('1 duplicate ID will be skipped')
    expect(dialog).toHaveTextContent('1 conflicting name will be renamed')
    expect(dialog).toHaveTextContent('Existing projects are never overwritten or removed by an import.')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import projects' }))
    expect(
      await screen.findByText(/Imported 2 projects · 1 duplicate skipped · 1 renamed/),
    ).toBeInTheDocument()

    const projects = loadProjects()
    expect(projects).toHaveLength(4)
    expect(projects.map((project) => project.name)).toEqual(
      expect.arrayContaining([
        'Bakery site',
        'Law firm brochure',
        'Law firm brochure (imported)',
        'Fresh project',
      ]),
    )
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).activeProjectId).toBe('prj_1')
  })

  it('rejects malformed JSON without touching stored data', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    const before = window.localStorage.getItem(STORAGE_KEY)
    render(<AnalyseRequest />)

    fireEvent.change(screen.getByLabelText('Import projects from a JSON backup file'), {
      target: { files: [new File(['{broken json'], 'broken.json', { type: 'application/json' })] },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/not valid JSON/)
    expect(alert).toHaveTextContent('Nothing was imported.')
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(before)
    expect(loadProjects()).toHaveLength(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('rejects an unsupported backup version without touching stored data', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    const before = window.localStorage.getItem(STORAGE_KEY)
    const future = { ...buildBackup([makeProject('prj_9', 'From the future')]), version: 2 }
    render(<AnalyseRequest />)

    fireEvent.change(screen.getByLabelText('Import projects from a JSON backup file'), {
      target: { files: [new File([JSON.stringify(future)], 'v2.json', { type: 'application/json' })] },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/version 2/)
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(before)
    expect(loadProjects()).toHaveLength(1)
  })
})

describe('PDF export', () => {
  it('generates and downloads a PDF for the open project', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('button', { name: 'Download this project brief as a PDF' }))
    expect(
      await screen.findByText(/Downloaded BriefReady_bakery-site_Brief_2026-12-31\.pdf · 3 pages/),
    ).toBeInTheDocument()
    expect(downloadProjectPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        project: expect.objectContaining({ id: 'prj_1', name: 'Bakery site' }),
        checklist: expect.any(Array),
      }),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reports a PDF failure without changing the project', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    downloadProjectPdf.mockRejectedValueOnce(new Error('font embedding failed'))
    render(<AnalyseRequest />)

    fireEvent.click(screen.getByRole('button', { name: 'Download this project brief as a PDF' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'PDF export failed — font embedding failed. Your project was not changed.',
    )
    expect(loadProjects()).toHaveLength(1)
  })
})

describe('checklist status updates', () => {
  it('ignores a second status change while one is in flight', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)
    fireEvent.click(screen.getByRole('tab', { name: /Requirements Checklist/ }))

    let resolveUpdate
    updateChecklist.mockReturnValue(new Promise((resolve) => { resolveUpdate = resolve }))
    const budgetGroup = screen.getByRole('group', { name: 'Status for budget around $2000' })
    const timelineGroup = screen.getByRole('group', { name: 'Status for ready by March' })

    fireEvent.click(within(budgetGroup).getByRole('button', { name: 'Reviewed' }))
    // A different item's button is NOT disabled — the guard must hold.
    fireEvent.click(within(timelineGroup).getByRole('button', { name: 'Completed' }))
    expect(updateChecklist).toHaveBeenCalledTimes(1)

    resolveUpdate(makeWorkspace())
    await act(async () => {})
  })

  it('reverts the optimistic status when the backend responds invalidly', async () => {
    seedStore([makeProject('prj_1', 'Bakery site')])
    render(<AnalyseRequest />)
    fireEvent.click(screen.getByRole('tab', { name: /Requirements Checklist/ }))

    updateChecklist.mockResolvedValueOnce({ bogus: true })
    const group = screen.getByRole('group', { name: 'Status for budget around $2000' })
    fireEvent.click(within(group).getByRole('button', { name: 'Reviewed' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/unexpected checklist response/)
    const reverted = screen.getByRole('group', { name: 'Status for budget around $2000' })
    expect(within(reverted).getByRole('button', { name: 'Reviewed' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})
