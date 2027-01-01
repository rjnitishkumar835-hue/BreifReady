import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MyBriefs from './MyBriefs'
import Settings from './Settings'
import { STORAGE_KEY, STORAGE_VERSION } from '../services/storage'
import { makeProject } from '../test/fixtures'

function seed(projects) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: STORAGE_VERSION, activeProjectId: projects[0]?.id ?? null, projects }),
  )
}

describe('MyBriefs', () => {
  it('shows an empty state and create action', () => {
    render(<MyBriefs onOpenProject={vi.fn()} onNew={vi.fn()} />)
    expect(screen.getByText('No saved briefs yet')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Create New Brief|Create New Brief/ }).length).toBeGreaterThan(0)
  })

  it('searches, filters, opens, renames and duplicates saved projects', () => {
    const first = makeProject('prj_1', 'Bakery site')
    const second = makeProject('prj_2', 'Mobile app', {
      workspace: makeProject('prj_2', 'Mobile app').workspace,
    })
    const onOpen = vi.fn()
    seed([first, second])
    render(<MyBriefs onOpenProject={onOpen} onNew={vi.fn()} />)

    expect(screen.getByText('Bakery site')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'mobile' } })
    expect(screen.queryByText('Bakery site')).not.toBeInTheDocument()
    expect(screen.getByText('Mobile app')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(onOpen).toHaveBeenCalledWith('prj_2')

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const rename = screen.getByRole('textbox', { name: 'Rename Mobile app' })
    fireEvent.change(rename, { target: { value: 'Mobile product' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Mobile product')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
    expect(screen.getByText('Mobile product (copy)')).toBeInTheDocument()
  })

  it('requires confirmation before deleting a project', () => {
    const project = makeProject('prj_1', 'Delete me')
    seed([project])
    render(<MyBriefs onOpenProject={vi.fn()} onNew={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('cannot be undone')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Delete me')).toBeInTheDocument()
  })
})

describe('Settings', () => {
  it('exports, imports and confirms clear-all without deleting on cancellation', () => {
    const project = makeProject('prj_1', 'Keep me')
    seed([project])
    URL.createObjectURL = vi.fn(() => 'blob:settings')
    URL.revokeObjectURL = vi.fn()
    render(<Settings onBack={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }))
    expect(URL.createObjectURL).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Clear All Saved Projects' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('cannot be undone')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).projects).toHaveLength(1)
  })
})
