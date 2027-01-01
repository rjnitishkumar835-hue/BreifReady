import { useRef, useState } from 'react'
import Panel from '../components/ui/Panel'
import ConfirmDialog from '../components/projects/ConfirmDialog'
import { backupFilename, buildBackup, MAX_BACKUP_BYTES, parseBackup } from '../services/backup'
import { clearProjects, importProjects, loadProjects, planImport } from '../services/storage'

function downloadJson(projects) {
  const blob = new Blob([JSON.stringify(buildBackup(projects), null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = backupFilename()
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export default function Settings({ onBack }) {
  const [projects, setProjects] = useState(() => loadProjects())
  const [notice, setNotice] = useState(null)
  const [dialog, setDialog] = useState(null)
  const inputRef = useRef(null)
  const refresh = () => setProjects(loadProjects())

  const exportBackup = () => {
    downloadJson(projects)
    setNotice({ tone: 'success', text: `Exported ${projects.length} project${projects.length === 1 ? '' : 's'} successfully.` })
  }

  const readImport = async (file) => {
    if (!file) return
    if (file.size > MAX_BACKUP_BYTES) {
      setNotice({ tone: 'error', text: 'That backup file is too large.' })
      return
    }
    const parsed = parseBackup(await file.text())
    if (!parsed.ok) {
      setNotice({ tone: 'error', text: parsed.message })
      return
    }
    const plan = planImport(projects, parsed.projects)
    setDialog({ kind: 'import', plan, projects: parsed.projects })
  }

  const confirmImport = () => {
    const result = importProjects(dialog.projects)
    setDialog(null)
    if (!result.ok) setNotice({ tone: 'error', text: result.message })
    else {
      refresh()
      setNotice({ tone: 'success', text: `Imported ${result.imported} project${result.imported === 1 ? '' : 's'}.` })
    }
  }

  const confirmClear = () => {
    const result = clearProjects()
    setDialog(null)
    if (!result.ok) setNotice({ tone: 'error', text: result.message })
    else {
      refresh()
      setNotice({ tone: 'success', text: 'All saved projects were cleared.' })
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Workspace preferences</p>
        <div className="mt-1 flex items-end justify-between gap-3"><div><h2 className="text-2xl font-semibold tracking-tight text-slate-900">Settings</h2><p className="mt-2 text-sm leading-6 text-slate-600">Manage appearance and the project data stored in this browser.</p></div><button type="button" onClick={onBack} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Back to Dashboard</button></div>
      </section>
      {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${notice.tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{notice.text}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Appearance" description="The currently supported application theme.">
          <div className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3"><div><p className="text-sm font-semibold text-slate-900">BriefReady workspace theme</p><p className="mt-1 text-xs text-slate-600">The current release supports the existing light workspace theme.</p></div><span className="rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold text-white">Active</span></div>
        </Panel>
        <Panel title="Project data" description="Backups use the existing versioned BriefReady JSON format.">
          <p className="text-sm text-slate-700"><span className="font-semibold">{projects.length}</span> saved project{projects.length === 1 ? '' : 's'} · {new Blob([JSON.stringify(projects)]).size.toLocaleString()} bytes of stored project data</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={exportBackup} disabled={projects.length === 0} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">Export Backup</button>
            <button type="button" onClick={() => inputRef.current?.click()} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Import Backup</button>
            <input ref={inputRef} type="file" accept="application/json,.json" className="sr-only" aria-label="Import backup from settings" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; readImport(file) }} />
          </div>
        </Panel>
        <Panel title="Data management" description="Clear local data only when you are sure.">
          <p className="text-sm leading-6 text-slate-600">This removes every saved brief from this browser. Export a backup first if you may need the projects later.</p>
          <button type="button" onClick={() => setDialog({ kind: 'clear' })} disabled={projects.length === 0} className="mt-4 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50">Clear All Saved Projects</button>
        </Panel>
        <Panel title="About BriefReady" description="Project information">
          <p className="text-sm leading-6 text-slate-600">BriefReady turns unclear client requests into structured, evidence-backed project briefs without turning guesses into requirements.</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs"><div><dt className="text-slate-500">Team</dt><dd className="mt-1 font-semibold text-slate-800">Team ARCHE</dd></div><div><dt className="text-slate-500">Phase</dt><dd className="mt-1 font-semibold text-slate-800">Phase 5</dd></div><div><dt className="text-slate-500">Version</dt><dd className="mt-1 font-semibold text-slate-800">0.1.0</dd></div></dl>
        </Panel>
      </div>
      {dialog?.kind === 'clear' && <ConfirmDialog open destructive title="Clear all saved projects?" confirmLabel="Clear everything" cancelLabel="Cancel" onCancel={() => setDialog(null)} onConfirm={confirmClear}><p>This permanently deletes all saved briefs from this browser. This cannot be undone.</p></ConfirmDialog>}
      {dialog?.kind === 'import' && <ConfirmDialog open title="Import backup projects?" confirmLabel="Import projects" cancelLabel="Cancel" onCancel={() => setDialog(null)} onConfirm={confirmImport}><p>{dialog.plan.accepted.length} new project{dialog.plan.accepted.length === 1 ? '' : 's'} will be added. Existing projects will not be overwritten.</p></ConfirmDialog>}
    </div>
  )
}
