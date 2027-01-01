import { useState } from 'react'
import Panel from '../ui/Panel'
import { MAX_NAME_LENGTH, MAX_PROJECTS } from '../../services/storage'

function formatDate(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatDateTime(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${formatDate(iso)} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

function previewOf(request) {
  const flat = String(request).replace(/\s+/g, ' ').trim()
  return flat.length > 110 ? `${flat.slice(0, 107)}…` : flat
}

// Saved-projects dashboard (Phase 4): list, count, active marker, open,
// inline rename, delete (with confirmation handled by the container),
// new project, JSON export/import, empty state and the privacy note.
// Presentational — every action is a callback into the container.
export default function ProjectsPanel({
  projects,
  activeId,
  storageAvailable = true,
  notice = null,
  onDismissNotice,
  onOpen,
  onNew,
  onRename,
  onDelete,
  onExport,
  onImportFile,
}) {
  const [renamingId, setRenamingId] = useState(null)
  const [draft, setDraft] = useState('')
  const [rowError, setRowError] = useState(null)

  const count = projects.length
  const atLimit = count >= MAX_PROJECTS

  const startRename = (project) => {
    setRenamingId(project.id)
    setDraft(project.name)
    setRowError(null)
  }

  const cancelRename = () => {
    setRenamingId(null)
    setDraft('')
    setRowError(null)
  }

  const commitRename = () => {
    const result = onRename(renamingId, draft)
    if (result && result.ok === false) {
      setRowError(result.message)
      return
    }
    cancelRename()
  }

  const actionButton =
    'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'

  return (
    <Panel
      title="Saved projects"
      description={`Stored only in this browser · ${count} of ${MAX_PROJECTS} slots used`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onNew}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            New project
          </button>
          <button type="button" onClick={onExport} disabled={!storageAvailable || count === 0} className={actionButton}>
            Export JSON
          </button>
          <label className={`${actionButton} cursor-pointer ${!storageAvailable ? 'pointer-events-none opacity-60' : ''}`}>
            Import JSON
            <input
              type="file"
              accept="application/json,.json"
              aria-label="Import projects from a JSON backup file"
              className="sr-only"
              disabled={!storageAvailable}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) onImportFile(file)
              }}
            />
          </label>
        </div>
      }
    >
      {notice && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`mb-3 flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs leading-5 ${
            notice.tone === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : notice.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Dismiss message"
            className="shrink-0 font-semibold opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {!storageAvailable && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
          This browser is blocking local storage — saved projects cannot be created, opened or
          imported. The analysis itself still works.
        </div>
      )}

      {count === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center">
          <p className="text-sm font-medium text-slate-700">No saved projects yet</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">
            Analyse a client request to create your first project, or import a JSON backup you
            exported earlier. Everything stays in this browser.
          </p>
          <button
            type="button"
            onClick={onNew}
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            Start a new project
          </button>
        </div>
      ) : (
        <>
          {atLimit && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
              Storage limit reached ({MAX_PROJECTS} projects). Saving a new project will remove the
              least recently updated one — export a JSON backup first if you want to keep
              everything.
            </p>
          )}

          <ul className="space-y-2.5">
            {projects.map((project) => {
              const isActive = project.id === activeId
              const isRenaming = renamingId === project.id
              return (
                <li
                  key={project.id}
                  className={`rounded-lg border p-3 ${
                    isActive
                      ? 'border-indigo-300 bg-indigo-50/50 ring-1 ring-indigo-200'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isActive && (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700 ring-1 ring-inset ring-indigo-200">
                            Active
                          </span>
                        )}
                        {isRenaming ? (
                          <span className="sr-only">Renaming project</span>
                        ) : (
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {project.name || 'Untitled project'}
                          </p>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500" title={project.originalRequest}>
                        {previewOf(project.originalRequest)}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Created {formatDate(project.createdAt)} · Updated{' '}
                        {formatDateTime(project.updatedAt)}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      {!isRenaming && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpen(project.id)}
                            aria-label={`Open project ${project.name}`}
                            className={actionButton}
                          >
                            {isActive ? 'Opened' : 'Open'}
                          </button>
                          <button
                            type="button"
                            onClick={() => startRename(project)}
                            aria-label={`Rename project ${project.name}`}
                            className={actionButton}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(project)}
                            aria-label={`Delete project ${project.name}`}
                            className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isRenaming && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="sr-only" htmlFor={`rename-${project.id}`}>
                        New name for project {project.name}
                      </label>
                      <input
                        id={`rename-${project.id}`}
                        type="text"
                        value={draft}
                        maxLength={MAX_NAME_LENGTH}
                        autoFocus
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') commitRename()
                          if (event.key === 'Escape') cancelRename()
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <button
                        type="button"
                        onClick={commitRename}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={cancelRename}
                        className={actionButton}
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {rowError && renamingId === project.id && (
                    <p role="alert" className="mt-2 text-xs text-red-600">
                      {rowError}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}

      <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] leading-5 text-slate-400">
        Privacy: projects are stored only in this browser's localStorage — never on a server, never
        sent anywhere. Clearing browser site data permanently removes them, and storage is
        specific to this browser and origin. No credentials, passwords or API keys are ever stored.
        Use <span className="font-semibold text-slate-500">Export JSON</span> to keep a backup.
      </p>
    </Panel>
  )
}
