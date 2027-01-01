import { useEffect, useRef, useState } from 'react'
import Panel from '../ui/Panel'
import RequestForm from './RequestForm'
import ProjectBar from './ProjectBar'
import AnalysisResults from './AnalysisResults'
import ProjectBrief from './ProjectBrief'
import ClientQuestions from './ClientQuestions'
import RequirementsChecklist from './RequirementsChecklist'
import WorkspaceTabs from './WorkspaceTabs'
import ProjectsPanel from '../projects/ProjectsPanel'
import ConfirmDialog from '../projects/ConfirmDialog'
import { generateBrief, updateChecklist } from '../../services/api'
import {
  applyChecklistStatuses,
  deleteProject,
  importProjects,
  isStorageAvailable,
  isValidWorkspace,
  loadActiveProject,
  loadProjects,
  MAX_PROJECTS,
  newProjectId,
  openProject,
  planImport,
  renameProject,
  saveProject,
} from '../../services/storage'
import { backupFilename, buildBackup, parseBackup, MAX_BACKUP_BYTES } from '../../services/backup'
import { downloadProjectPdf } from '../../services/pdf'

const MAX_LENGTH = 8000
const SAVE_DEBOUNCE_MS = 250

// Default project name: the request's first sentence, capped for display.
function deriveProjectName(request) {
  const first = request.split(/[.!?\n]/)[0]?.trim() || request.trim()
  const name = first || 'Untitled project'
  return name.length > 60 ? `${name.slice(0, 57)}…` : name
}

function statusesFrom(checklist) {
  return Object.fromEntries(checklist.map((item) => [item.id, item.status]))
}

// Trigger a browser download for a generated Blob (JSON backup / PDF).
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// Container: owns form state, client-side validation, the Phase 3 workspace
// call, checklist status updates, question edits — and all Phase 4 project
// management, backup and PDF export. Every localStorage access goes through
// services/storage.js; file formats through services/backup.js and pdf.js.
export default function AnalyseRequest({
  onProjectsChange,
  openProjectId = null,
  onProjectHandled,
}) {
  const [message, setMessage] = useState('')
  const [error, setError] = useState(null)
  const [workspace, setWorkspace] = useState(null)
  const [submittedMessage, setSubmittedMessage] = useState('')
  const [activeTab, setActiveTab] = useState('analysis')
  const [checklist, setChecklist] = useState([])
  const [checklistBusy, setChecklistBusy] = useState(null)
  const [checklistError, setChecklistError] = useState(null)
  const [loading, setLoading] = useState(false)

  // Persistence state
  const [projectId, setProjectId] = useState(null)
  const [projectName, setProjectName] = useState('')
  const [createdAt, setCreatedAt] = useState(null)
  const [questionEdits, setQuestionEdits] = useState({})
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error | disabled
  const [savedAt, setSavedAt] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [saveNotice, setSaveNotice] = useState(null)
  const [hasStoredProject, setHasStoredProject] = useState(false)

  // Project management state
  const [projects, setProjects] = useState([])
  const [panelNotice, setPanelNotice] = useState(null) // { tone, text }
  const [dialog, setDialog] = useState(null) // { kind: 'delete' | 'import', … }
  const [pdf, setPdf] = useState({ busy: false, error: null, done: null })

  const storageOk = isStorageAvailable()

  // Latest-state snapshot for the persistence layer. Refreshed after every
  // render, so a deferred save always writes current data even when a
  // handler's closure still holds pre-update values.
  const snapshotRef = useRef(null)
  const timerRef = useRef(null)
  const submittingRef = useRef(false)
  const checklistBusyRef = useRef(false)
  const pdfDoneTimerRef = useRef(null)

  useEffect(() => {
    snapshotRef.current = {
      projectId,
      projectName,
      createdAt,
      submittedMessage,
      workspace,
      checklist,
      questionEdits,
    }
  })

  // The exact record shape written to storage — shared by saves and PDF.
  const buildRecord = (snap) => ({
    id: snap.projectId,
    name: snap.projectName.trim() || deriveProjectName(snap.submittedMessage),
    originalRequest: snap.submittedMessage,
    workspace: { ...snap.workspace, checklist: snap.checklist },
    questionEdits: snap.questionEdits,
    checklistStatuses: statusesFrom(snap.checklist),
    createdAt: snap.createdAt || undefined,
  })

  const refreshProjects = () => {
    const next = loadProjects()
    setProjects(next)
    onProjectsChange?.(next)
  }

  // Load a stored record into the workspace view (used on start, open and
  // after deleting the active project).
  const applyProject = (project) => {
    setMessage(project.originalRequest)
    setSubmittedMessage(project.originalRequest)
    setWorkspace(project.workspace)
    setChecklist(
      applyChecklistStatuses(project.workspace.checklist, project.checklistStatuses),
    )
    setQuestionEdits(project.questionEdits ?? {})
    setProjectId(project.id)
    setProjectName(project.name)
    setCreatedAt(project.createdAt)
    setActiveTab('analysis')
    setSaveState('saved')
    setSavedAt(project.updatedAt)
    setSaveError(null)
    setChecklistError(null)
    setError(null)
    setHasStoredProject(true)
  }

  // Close the workspace view without touching storage. The empty-state hint
  // reflects whether projects still exist in this browser.
  const resetWorkspaceView = () => {
    setMessage('')
    setError(null)
    setWorkspace(null)
    setChecklist([])
    setSubmittedMessage('')
    setChecklistError(null)
    setActiveTab('analysis')
    setProjectId(null)
    setProjectName('')
    setCreatedAt(null)
    setQuestionEdits({})
    setSaveState(storageOk ? 'idle' : 'disabled')
    setSaveError(null)
    setHasStoredProject(loadProjects().length > 0)
  }

  // Persist one snapshot immediately. `overrides` supplies values that were
  // just set — their re-render has not happened yet when this is called.
  const persist = (overrides = {}) => {
    const snap = { ...snapshotRef.current, ...overrides }
    if (!snap.workspace || !snap.projectId) return { ok: false, code: 'invalid', message: 'There is no analysed project to save yet.' }

    const result = saveProject(buildRecord(snap))

    if (result.ok) {
      setSaveState('saved')
      setSavedAt(result.project.updatedAt)
      setSaveError(null)
      setHasStoredProject(true)
      refreshProjects()
    } else if (result.code === 'unavailable') {
      setSaveState('disabled')
      setSaveError(result.message)
    } else {
      setSaveState('error')
      setSaveError(result.message)
    }
    return result
  }

  const handleSaveProject = () => {
    flushPendingSave()
    const wasSaved = Boolean(savedAt)
    const result = persist()
    if (result.ok) {
      setSaveNotice(wasSaved ? 'Changes saved successfully.' : 'Project saved successfully.')
    } else {
      setSaveNotice(null)
      setSaveError(result.message)
    }
  }

  // Debounced save for keystroke-level changes (name, question edits).
  // Shows "Saving…" while pending so the indicator is honest.
  const schedulePersist = () => {
    if (!snapshotRef.current?.workspace) return
    setSaveState('saving')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      persist()
    }, SAVE_DEBOUNCE_MS)
  }

  // Flush a pending debounced save — used before switching/deleting projects
  // and on unmount/beforeunload so no edit is ever lost during navigation.
  const flushPendingSave = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
      persist()
    }
  }

  // Restore on application start, register flush hooks and the "New project"
  // shortcut dispatched by the dashboard's New Brief button.
  useEffect(() => {
    if (isStorageAvailable()) {
      refreshProjects()
      const project = openProjectId ? openProject(openProjectId).project : loadActiveProject()
      if (project) applyProject(project)
      if (openProjectId) onProjectHandled?.()
    } else {
      setSaveState('disabled')
    }

    const onNewProjectShortcut = () => handleNewProject()
    const onOpenProjectShortcut = (event) => {
      if (event?.detail?.id) handleOpenProject(event.detail.id)
    }
    window.addEventListener('briefready:new-project', onNewProjectShortcut)
    window.addEventListener('briefready:open-project', onOpenProjectShortcut)
    window.addEventListener('beforeunload', flushPendingSave)
    return () => {
      window.removeEventListener('briefready:new-project', onNewProjectShortcut)
      window.removeEventListener('briefready:open-project', onOpenProjectShortcut)
      window.removeEventListener('beforeunload', flushPendingSave)
      flushPendingSave()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // -------------------------------------------------------------------------
  // Analysis
  // -------------------------------------------------------------------------

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submittingRef.current) return // no duplicate submissions

    const trimmed = message.trim()
    if (!trimmed) {
      setWorkspace(null)
      setError('Please paste the client request before running the analysis.')
      return
    }
    if (trimmed.length > MAX_LENGTH) {
      setWorkspace(null)
      setError(`The request exceeds the ${MAX_LENGTH.toLocaleString()} character limit.`)
      return
    }

    submittingRef.current = true
    setLoading(true)
      setError(null)
      setSaveNotice(null)
    setChecklistError(null)
    try {
      const data = await generateBrief(trimmed)
      if (!isValidWorkspace(data)) {
        throw new Error(
          'The backend returned an unexpected response — nothing was saved. Please try again.',
        )
      }

      // Same request as the active project → update it in place (keeps its
      // id, name, question edits and checklist statuses). A different
      // request → a NEW project, so saved projects never overwrite
      // each other.
      const sameRequest = Boolean(projectId) && trimmed === submittedMessage
      const id = sameRequest ? projectId : newProjectId()
      const generatedTitle = data.analysis?.project_overview?.project_title
      const nextName = sameRequest && projectName
        ? projectName
        : (generatedTitle || deriveProjectName(trimmed))
      const restoredChecklist = sameRequest
        ? applyChecklistStatuses(data.checklist, statusesFrom(checklist))
        : data.checklist
      const keptEdits = sameRequest ? questionEdits : {}
      const nextCreatedAt = sameRequest ? createdAt : null

      setWorkspace(data)
      setChecklist(restoredChecklist)
      setSubmittedMessage(trimmed)
      setActiveTab('analysis')
      setProjectId(id)
      setProjectName(nextName)
      setCreatedAt(nextCreatedAt)
      setQuestionEdits(keptEdits)
      setSaveState('saving')
      persist({
        projectId: id,
        projectName: nextName,
        createdAt: nextCreatedAt,
        submittedMessage: trimmed,
        workspace: data,
        checklist: restoredChecklist,
        questionEdits: keptEdits,
      })
      refreshProjects()
    } catch (requestError) {
      setWorkspace(null)
      setError(requestError.message)
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  const handleClear = () => {
    // Closes the workspace view only. The saved project, its id, name,
    // question edits and checklist marks stay in storage, so re-analysing
    // the same request updates the same project instead of duplicating it.
    setMessage('')
    setError(null)
    setWorkspace(null)
    setChecklistError(null)
    setActiveTab('analysis')
    setSaveState('idle')
    setSaveError(null)
  }

  // -------------------------------------------------------------------------
  // Workspace edits
  // -------------------------------------------------------------------------

  const handleNameChange = (value) => {
    setProjectName(value)
    schedulePersist()
  }

  const handleQuestionEdit = (id, text) => {
    setQuestionEdits((current) => ({ ...current, [id]: text }))
    schedulePersist()
  }

  const handleQuestionReset = (id) => {
    setQuestionEdits((current) => {
      if (!(id in current)) return current
      const next = { ...current }
      delete next[id]
      return next
    })
    schedulePersist()
  }

  // Optimistic status change; the server response is authoritative because
  // it regenerates the checklist (text and evidence can never drift).
  // The server applies updates onto a fresh baseline (all "pending"), so we
  // send every non-pending status each time — otherwise earlier marks would
  // be lost on the round-trip.
  const handleStatusChange = async (id, status) => {
    if (checklistBusyRef.current) return // no duplicate submissions
    const previous = checklist
    const next = previous.map((item) => (item.id === id ? { ...item, status } : item))
    const updates = next
      .filter((item) => item.status !== 'pending')
      .map((item) => ({ id: item.id, status: item.status }))

    checklistBusyRef.current = true
    setChecklistError(null)
    setChecklist(next)
    setChecklistBusy(id)
    try {
      const data = await updateChecklist(submittedMessage, updates)
      if (!data || !Array.isArray(data.checklist)) {
        throw new Error('The backend returned an unexpected checklist response.')
      }
      setChecklist(data.checklist)
      persist({ checklist: data.checklist })
    } catch (requestError) {
      setChecklist(previous)
      setChecklistError(requestError.message)
    } finally {
      checklistBusyRef.current = false
      setChecklistBusy(null)
    }
  }

  // -------------------------------------------------------------------------
  // Project management (Phase 4)
  // -------------------------------------------------------------------------

  const handleNewProject = () => {
    flushPendingSave() // keep any pending edits of the current project
    resetWorkspaceView()
    document.getElementById('client-request')?.focus()
  }

  const handleOpenProject = (id) => {
    if (id === projectId && workspace) return // already open
    flushPendingSave() // switching never loses unsaved changes
    setPanelNotice(null)
    const result = openProject(id)
    if (!result.ok) {
      setPanelNotice({ tone: 'error', text: result.message })
      refreshProjects()
      return
    }
    applyProject(result.project)
    refreshProjects()
  }

  const handleRenameProject = (id, name) => {
    const result = renameProject(id, name)
    if (!result.ok) return result // panel displays the message
    refreshProjects()
    if (id === projectId) {
      setProjectName(result.project.name)
      setSavedAt(result.project.updatedAt)
      setSaveState('saved')
      setSaveError(null)
    }
    return result
  }

  const handleDeleteRequest = (project) =>
    setDialog({ kind: 'delete', id: project.id, name: project.name })

  const confirmDelete = () => {
    const target = dialog
    setDialog(null)
    if (!target || target.kind !== 'delete') return

    flushPendingSave() // save pending edits first — then delete the record
    const result = deleteProject(target.id)
    refreshProjects()
    if (!result.ok) {
      setPanelNotice({ tone: 'error', text: result.message })
      return
    }
    setPanelNotice({ tone: 'success', text: `Deleted “${target.name}”.` })

    if (target.id === projectId) {
      // The active project was deleted: show another saved project, or the
      // empty state when none remain.
      if (result.activeProjectId) {
        const next = openProject(result.activeProjectId)
        if (next.ok) {
          applyProject(next.project)
        } else {
          resetWorkspaceView()
          setHasStoredProject(false)
        }
      } else {
        resetWorkspaceView()
        setHasStoredProject(false)
      }
    }
  }

  // -------------------------------------------------------------------------
  // JSON backup (Phase 4)
  // -------------------------------------------------------------------------

  const handleExportJson = () => {
    try {
      const list = loadProjects()
      if (list.length === 0) {
        setPanelNotice({ tone: 'info', text: 'There are no saved projects to export yet.' })
        return
      }
      const filename = backupFilename()
      const blob = new Blob([JSON.stringify(buildBackup(list), null, 2)], {
        type: 'application/json',
      })
      triggerDownload(blob, filename)
      setPanelNotice({
        tone: 'success',
        text: `Exported ${list.length} project${list.length === 1 ? '' : 's'} to ${filename}.`,
      })
    } catch (exportError) {
      setPanelNotice({
        tone: 'error',
        text: `Export failed — ${exportError?.message || 'unknown error'}. Your saved projects were not changed.`,
      })
    }
  }

  const handleImportFile = async (file) => {
    if (!file) return
    setPanelNotice(null)
    if (file.size > MAX_BACKUP_BYTES) {
      setPanelNotice({
        tone: 'error',
        text: 'That file is too large to be a BriefReady backup — nothing was imported.',
      })
      return
    }
    let text
    try {
      text = await file.text()
    } catch {
      setPanelNotice({ tone: 'error', text: 'The selected file could not be read — nothing was imported.' })
      return
    }
    const parsed = parseBackup(text)
    if (!parsed.ok) {
      setPanelNotice({ tone: 'error', text: `${parsed.message} Nothing was imported.` })
      return
    }
    const plan = planImport(loadProjects(), parsed.projects)
    const nothingNew =
      plan.accepted.length === 0 &&
      plan.duplicates === 0 &&
      plan.renamed === 0 &&
      plan.invalid === 0 &&
      plan.overflow === 0
    if (nothingNew) {
      setPanelNotice({ tone: 'info', text: 'That backup contains no new projects to import.' })
      return
    }
    setDialog({ kind: 'import', filename: file.name, projects: parsed.projects, plan })
  }

  const confirmImport = () => {
    const target = dialog
    setDialog(null)
    if (!target || target.kind !== 'import') return

    const result = importProjects(target.projects)
    refreshProjects()
    if (!result.ok) {
      setPanelNotice({ tone: 'error', text: `${result.message} Existing projects were not changed.` })
      return
    }

    const parts = [`Imported ${result.imported} project${result.imported === 1 ? '' : 's'}`]
    if (result.duplicates > 0) parts.push(`${result.duplicates} duplicate skipped`)
    if (result.renamed > 0) parts.push(`${result.renamed} renamed`)
    if (result.invalid > 0) parts.push(`${result.invalid} unreadable skipped`)
    if (result.overflow > 0) parts.push(`${result.overflow} over the limit skipped`)
    setPanelNotice({ tone: 'success', text: `${parts.join(' · ')}.` })

    // When no workspace is open, show the active project so the import is
    // immediately visible.
    if (!snapshotRef.current?.workspace && result.total > 0) {
      const active = loadActiveProject()
      if (active) applyProject(active)
    }
  }

  // -------------------------------------------------------------------------
  // PDF export (Phase 4)
  // -------------------------------------------------------------------------

  const handleExportPdf = async () => {
    const snap = snapshotRef.current
    if (!snap?.workspace || !snap.projectId || pdf.busy) return

    setPdf({ busy: true, error: null, done: null })
    try {
      const { pages, filename } = await downloadProjectPdf({
        project: buildRecord(snap),
        checklist: snap.checklist,
      })
      setPdf({
        busy: false,
        error: null,
        done: `Downloaded ${filename} · ${pages} page${pages === 1 ? '' : 's'}.`,
      })
    } catch (pdfError) {
      setPdf({
        busy: false,
        done: null,
        error: `PDF export failed — ${pdfError?.message || 'unknown error'}. Your project was not changed.`,
      })
    }
    if (pdfDoneTimerRef.current) clearTimeout(pdfDoneTimerRef.current)
    pdfDoneTimerRef.current = window.setTimeout(() => {
      setPdf((current) => ({ ...current, done: null }))
    }, 6000)
  }

  const counts = workspace
    ? {
        analysis: workspace.analysis.processing_status?.requirements_extracted ?? 0,
        brief: workspace.brief.sections.length,
        questions: workspace.questions.length,
        checklist: checklist.length,
      }
    : {}

  const importPlan = dialog?.kind === 'import' ? dialog.plan : null

  return (
    <div className="space-y-6">
      <ProjectsPanel
        projects={projects}
        activeId={projectId}
        storageAvailable={storageOk}
        notice={panelNotice}
        onDismissNotice={() => setPanelNotice(null)}
        onOpen={handleOpenProject}
        onNew={handleNewProject}
        onRename={handleRenameProject}
        onDelete={handleDeleteRequest}
        onExport={handleExportJson}
        onImportFile={handleImportFile}
      />

      <Panel
        title="Analyse a client request"
        description="Paste the request verbatim. The engine extracts only what is explicitly written — nothing is inferred."
      >
        <RequestForm
          value={message}
          onChange={setMessage}
          onSubmit={handleSubmit}
          loading={loading}
          error={error}
          maxLength={MAX_LENGTH}
          onClear={handleClear}
        />
      </Panel>

      {!workspace && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-6 text-center shadow-sm">
          <p className="text-sm font-medium text-slate-700">
            {hasStoredProject ? 'Workspace closed' : 'No saved project yet'}
          </p>
          <p className="mx-auto mt-1 max-w-lg text-xs leading-5 text-slate-500">
            {!storageOk
              ? 'This browser is blocking local storage, so nothing can be saved — the analysis itself still works.'
              : hasStoredProject
                ? 'Your project is saved in this browser. Reload the page to reopen it, or analyse a request again to continue.'
                : 'Paste a client request above and press Analyse request — the full workspace will be saved in this browser automatically.'}
          </p>
        </div>
      )}

      {workspace && (
        <div className="space-y-4">
          <ProjectBar
            name={projectName}
            onNameChange={handleNameChange}
            saveState={saveState}
            savedAt={savedAt}
            createdAt={createdAt}
            saveError={saveError}
            onSaveProject={handleSaveProject}
            saveNotice={saveNotice}
            onExportPdf={handleExportPdf}
            pdfBusy={pdf.busy}
            pdfError={pdf.error}
            pdfDone={pdf.done}
          />

          <WorkspaceTabs active={activeTab} onChange={setActiveTab} counts={counts} />

          <div role="tabpanel">
            {activeTab === 'analysis' && <AnalysisResults result={workspace.analysis} />}
            {activeTab === 'brief' && <ProjectBrief brief={workspace.brief} />}
            {activeTab === 'questions' && (
              <ClientQuestions
                questions={workspace.questions}
                edits={questionEdits}
                onEditChange={handleQuestionEdit}
                onEditReset={handleQuestionReset}
              />
            )}
            {activeTab === 'checklist' && (
              <RequirementsChecklist
                items={checklist}
                busy={checklistBusy}
                error={checklistError}
                onStatusChange={handleStatusChange}
              />
            )}
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          open
          title={`Delete “${dialog.name}”?`}
          confirmLabel="Delete project"
          cancelLabel="Keep it"
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={confirmDelete}
        >
          <p>
            This permanently removes the project — its request, brief, question edits and
            checklist marks — from this browser. It cannot be undone.
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Other saved projects are not affected. Export a JSON backup first if you want a copy.
          </p>
        </ConfirmDialog>
      )}

      {/* Import confirmation */}
      {dialog?.kind === 'import' && importPlan && (
        <ConfirmDialog
          open
          title={`Import from “${dialog.filename}”?`}
          confirmLabel="Import projects"
          cancelLabel="Cancel"
          onCancel={() => setDialog(null)}
          onConfirm={confirmImport}
        >
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <span className="font-semibold text-slate-800">{importPlan.accepted.length}</span>{' '}
              new project{importPlan.accepted.length === 1 ? '' : 's'} will be added
            </li>
            {importPlan.duplicates > 0 && (
              <li>{importPlan.duplicates} duplicate ID{importPlan.duplicates === 1 ? '' : 's'} will be skipped</li>
            )}
            {importPlan.renamed > 0 && (
              <li>{importPlan.renamed} conflicting name{importPlan.renamed === 1 ? '' : 's'} will be renamed</li>
            )}
            {importPlan.invalid > 0 && (
              <li>{importPlan.invalid} unreadable entr{importPlan.invalid === 1 ? 'y' : 'ies'} will be skipped</li>
            )}
            {importPlan.overflow > 0 && (
              <li>{importPlan.overflow} project{importPlan.overflow === 1 ? '' : 's'} do not fit the {MAX_PROJECTS}-project limit and will be skipped</li>
            )}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            Existing projects are never overwritten or removed by an import.
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}
