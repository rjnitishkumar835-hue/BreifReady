import { useMemo, useState } from 'react'
import Panel from '../components/ui/Panel'
import ConfirmDialog from '../components/projects/ConfirmDialog'
import {
  deleteProject,
  loadProjects,
  newProjectId,
  renameProject,
  saveProject,
} from '../services/storage'

function dateLabel(value, withTime = false) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString([], withTime
    ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: 'numeric' })
}

function projectType(project) {
  return project.workspace?.analysis?.project_overview?.project_type || 'Type not stated'
}

function projectStatus(project) {
  const checklist = project.workspace?.checklist || []
  const statuses = project.checklistStatuses || {}
  if (checklist.length > 0 && checklist.every((item) => ['reviewed', 'completed'].includes(statuses[item.id] || item.status))) {
    return 'Complete'
  }
  if ((project.workspace?.questions?.length || 0) > 0 || (project.workspace?.analysis?.conflicts?.length || 0) > 0) {
    return 'Needs review'
  }
  return 'In progress'
}

export default function MyBriefs({ onOpenProject, onNew }) {
  const [projects, setProjects] = useState(() => loadProjects())
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')
  const [renamingId, setRenamingId] = useState(null)
  const [draftName, setDraftName] = useState('')
  const [dialog, setDialog] = useState(null)
  const [notice, setNotice] = useState(null)

  const refresh = () => setProjects(loadProjects())
  const types = useMemo(() => ['All', ...new Set(projects.map(projectType))], [projects])
  const statuses = ['All', 'In progress', 'Needs review', 'Complete']
  const filtered = projects.filter((project) => {
    const text = `${project.name} ${project.originalRequest}`.toLowerCase()
    return (
      text.includes(query.toLowerCase().trim()) &&
      (typeFilter === 'All' || projectType(project) === typeFilter) &&
      (statusFilter === 'All' || projectStatus(project) === statusFilter)
    )
  })

  const commitRename = (id) => {
    const result = renameProject(id, draftName)
    if (!result.ok) {
      setNotice({ tone: 'error', text: result.message })
      return
    }
    setRenamingId(null)
    refresh()
    setNotice({ tone: 'success', text: 'Project renamed.' })
  }

  const duplicate = (project) => {
    const result = saveProject({
      ...project,
      id: newProjectId(),
      name: `${project.name} (copy)`.slice(0, 80),
      createdAt: new Date().toISOString(),
    })
    if (!result.ok) setNotice({ tone: 'error', text: result.message })
    else {
      refresh()
      setNotice({ tone: 'success', text: `Created a copy of “${project.name}”.` })
    }
  }

  const confirmDelete = () => {
    if (!dialog) return
    const result = deleteProject(dialog.id)
    setDialog(null)
    if (!result.ok) setNotice({ tone: 'error', text: result.message })
    else {
      refresh()
      setNotice({ tone: 'success', text: 'Project deleted.' })
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Workspace library</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">My Briefs</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Open, organise and continue every brief saved in this browser.</p>
          </div>
          <button type="button" onClick={onNew} className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500">Create New Brief</button>
        </div>
      </section>

      <Panel title="Saved projects" description={`${projects.length} project${projects.length === 1 ? '' : 's'} stored locally.`}>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-xs font-medium text-slate-600 md:col-span-1">
            Search
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search names or requests" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
          </label>
          <label className="text-xs font-medium text-slate-600">
            Project type
            <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100">
              {types.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Status
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100">
              {statuses.map((status) => <option key={status}>{status}</option>)}
            </select>
          </label>
        </div>

        {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`mt-4 rounded-lg px-3 py-2 text-xs ${notice.tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{notice.text}</p>}

        {filtered.length === 0 ? (
          <div className="mt-5 rounded-lg border border-dashed border-slate-300 px-5 py-12 text-center">
            <p className="text-sm font-semibold text-slate-800">{projects.length === 0 ? 'No saved briefs yet' : 'No briefs match these filters'}</p>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-slate-500">{projects.length === 0 ? 'Create a new brief or analyse a request from the Dashboard to begin.' : 'Try a different search or clear one of the filters.'}</p>
            {projects.length === 0 && <button type="button" onClick={onNew} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Create New Brief</button>}
          </div>
        ) : (
          <ul className="mt-5 grid gap-3 lg:grid-cols-2">
            {filtered.map((project) => (
              <li key={project.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {renamingId === project.id ? (
                      <div className="flex gap-2">
                        <input aria-label={`Rename ${project.name}`} value={draftName} onChange={(event) => setDraftName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && commitRename(project.id)} autoFocus className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-sm text-slate-900" />
                        <button type="button" onClick={() => commitRename(project.id)} className="text-xs font-semibold text-indigo-600">Save</button>
                      </div>
                    ) : <h3 className="truncate text-sm font-semibold text-slate-900">{project.name}</h3>}
                    <p className="mt-1 text-xs text-slate-500">{projectType(project)} · {projectStatus(project)}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-semibold text-indigo-700">{projectStatus(project)}</span>
                </div>
                <p className="mt-3 line-clamp-2 text-xs leading-5 text-slate-600">{project.originalRequest}</p>
                <p className="mt-3 text-[11px] text-slate-400">Created {dateLabel(project.createdAt)} · Modified {dateLabel(project.updatedAt, true)}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" onClick={() => onOpenProject(project.id)} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">Open</button>
                  <button type="button" onClick={() => { setRenamingId(project.id); setDraftName(project.name) }} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Rename</button>
                  <button type="button" onClick={() => duplicate(project)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Duplicate</button>
                  <button type="button" onClick={() => setDialog(project)} className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50">Delete</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {dialog && <ConfirmDialog open title={`Delete “${dialog.name}”?`} confirmLabel="Delete project" cancelLabel="Cancel" destructive onCancel={() => setDialog(null)} onConfirm={confirmDelete}><p>This permanently removes the saved brief and cannot be undone.</p></ConfirmDialog>}
    </div>
  )
}
