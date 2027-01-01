// ProjectsPanel tests: list rendering, active marker, rename, delete hand-off,
// empty state, notices and the 25-project limit warning (Phase 4).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import ProjectsPanel from './ProjectsPanel'
import { makeProject } from '../../test/fixtures'

// Shared callbacks are module-level mocks — clear call history per test so
// count assertions never depend on test order (implementations are kept).
beforeEach(() => {
  vi.clearAllMocks()
})

function seedProjects() {
  return [
    makeProject('prj_1', 'Bakery site', {
      originalRequest: 'We need a modern website for our bakery with a home page and contact form.',
      updatedAt: '2026-12-03T10:00:00.000Z',
    }),
    makeProject('prj_2', 'Law firm brochure', {
      originalRequest: 'We need a simple brochure website for our law firm with 4 pages.',
      updatedAt: '2026-12-02T10:00:00.000Z',
    }),
  ]
}

const baseProps = {
  storageAvailable: true,
  notice: null,
  onDismissNotice: vi.fn(),
  onOpen: vi.fn(),
  onNew: vi.fn(),
  onRename: vi.fn(() => ({ ok: true })),
  onDelete: vi.fn(),
  onExport: vi.fn(),
  onImportFile: vi.fn(),
}

function renderPanel(overrides = {}) {
  const props = { ...baseProps, ...overrides }
  return { ...render(<ProjectsPanel {...props} />), props }
}

describe('ProjectsPanel', () => {
  it('shows the project count and a professional empty state with an action', () => {
    const { props } = renderPanel({ projects: [] })
    expect(screen.getByText(/0 of 25 slots used/)).toBeInTheDocument()
    expect(screen.getByText('No saved projects yet')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }))
    expect(props.onNew).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Export JSON' })).toBeDisabled()
  })

  it('lists every project with preview, dates and the active marker', () => {
    renderPanel({ projects: seedProjects(), activeId: 'prj_1' })

    expect(screen.getByText('Bakery site')).toBeInTheDocument()
    expect(screen.getByText('Law firm brochure')).toBeInTheDocument()
    // Created/Updated lines (dates are locale-formatted, so assert structure)
    expect(screen.getAllByText(/Created/)).toHaveLength(2)
    expect(screen.getAllByText(/Updated/)).toHaveLength(2)
    // request previews
    expect(screen.getByText(/modern website for our bakery/)).toBeInTheDocument()
    expect(screen.getByText(/brochure website for our law firm/)).toBeInTheDocument()
    // exactly one Active badge, on prj_1
    const activeBadges = screen.getAllByText('Active')
    expect(activeBadges).toHaveLength(1)
    expect(activeBadges[0].closest('li')).toContainElement(screen.getByText('Bakery site'))
    expect(screen.getByText(/2 of 25 slots used/)).toBeInTheDocument()
  })

  it('opens a project through the callback', () => {
    const { props } = renderPanel({ projects: seedProjects(), activeId: 'prj_1' })
    fireEvent.click(screen.getByRole('button', { name: 'Open project Law firm brochure' }))
    expect(props.onOpen).toHaveBeenCalledWith('prj_2')
  })

  it('renames inline: edit, save, cancel with Escape', () => {
    const { props } = renderPanel({ projects: seedProjects(), activeId: 'prj_1' })

    fireEvent.click(screen.getByRole('button', { name: 'Rename project Bakery site' }))
    const input = screen.getByRole('textbox', { name: /New name for project Bakery site/ })
    expect(input.value).toBe('Bakery site')

    fireEvent.change(input, { target: { value: 'Bakery redesign' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onRename).toHaveBeenCalledWith('prj_1', 'Bakery redesign')
    expect(screen.queryByRole('textbox', { name: /New name for project/ })).not.toBeInTheDocument()

    // Escape cancels without calling rename
    fireEvent.click(screen.getByRole('button', { name: 'Rename project Law firm brochure' }))
    const second = screen.getByRole('textbox', { name: /New name for project Law firm/ })
    fireEvent.change(second, { target: { value: 'Should not be saved' } })
    fireEvent.keyDown(second, { key: 'Escape' })
    expect(props.onRename).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('textbox', { name: /New name for project/ })).not.toBeInTheDocument()
  })

  it('surfaces a rename failure next to the field', () => {
    renderPanel({
      projects: seedProjects(),
      activeId: 'prj_1',
      onRename: vi.fn(() => ({ ok: false, message: 'A project name cannot be empty.' })),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Rename project Bakery site' }))
    const input = screen.getByRole('textbox', { name: /New name for project Bakery site/ })
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('A project name cannot be empty.')
  })

  it('hands the whole project record to the delete confirmation', () => {
    const { props } = renderPanel({ projects: seedProjects(), activeId: 'prj_1' })
    fireEvent.click(screen.getByRole('button', { name: 'Delete project Law firm brochure' }))
    expect(props.onDelete).toHaveBeenCalledTimes(1)
    expect(props.onDelete.mock.calls[0][0]).toMatchObject({ id: 'prj_2', name: 'Law firm brochure' })
  })

  it('renders notices accessibly and dismisses them', () => {
    const { props, rerender } = renderPanel({
      projects: seedProjects(),
      notice: { tone: 'error', text: 'Import failed — nothing was imported.' },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Import failed')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }))
    expect(props.onDismissNotice).toHaveBeenCalled()

    rerender(<ProjectsPanel {...baseProps} projects={seedProjects()} notice={{ tone: 'success', text: 'Exported 2 projects.' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Exported 2 projects.')
  })

  it('warns at the 25-project limit', () => {
    const many = Array.from({ length: 25 }, (_, i) => makeProject(`prj_${i}`, `Project ${i}`))
    renderPanel({ projects: many, activeId: 'prj_0' })
    expect(screen.getByText(/Storage limit reached \(25 projects\)/)).toBeInTheDocument()
    expect(screen.getByText(/25 of 25 slots used/)).toBeInTheDocument()
  })

  it('exposes export and import controls', () => {
    const { props } = renderPanel({ projects: seedProjects(), activeId: 'prj_1' })
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))
    expect(props.onExport).toHaveBeenCalledTimes(1)

    const fileInput = screen.getByLabelText('Import projects from a JSON backup file')
    const file = new File(['{"schema":"briefready-backup"}'], 'backup.json', {
      type: 'application/json',
    })
    fireEvent.change(fileInput, { target: { files: [file] } })
    expect(props.onImportFile).toHaveBeenCalledWith(file)
  })

  it('shows the privacy and data-storage explanation', () => {
    renderPanel({ projects: seedProjects(), activeId: 'prj_1' })
    expect(screen.getByText(/stored only in this browser's localStorage/)).toBeInTheDocument()
    expect(screen.getByText(/Clearing browser site data permanently removes them/)).toBeInTheDocument()
    expect(screen.getByText(/No credentials, passwords or API keys are ever stored/)).toBeInTheDocument()
  })

  it('warns when storage is unavailable', () => {
    renderPanel({ projects: [], storageAvailable: false })
    expect(screen.getByText(/blocking local storage/)).toBeInTheDocument()
  })
})
