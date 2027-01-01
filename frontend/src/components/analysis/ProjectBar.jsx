import SaveIndicator from './SaveIndicator'
import { MAX_NAME_LENGTH } from '../../services/storage'

function formatTimestamp(iso) {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Bar above the workspace: editable project name, save indicator, PDF export
// and timestamps. Presentational — all state and persistence live in the
// AnalyseRequest container.
export default function ProjectBar({
  name,
  onNameChange,
  saveState,
  savedAt,
  createdAt,
  saveError,
  onSaveProject,
  saveNotice = null,
  onExportPdf,
  pdfBusy = false,
  pdfError = null,
  pdfDone = null,
}) {
  const created = formatTimestamp(createdAt)
  const updated = formatTimestamp(savedAt)

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <label
            htmlFor="project-name"
            className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
          >
            Project
          </label>
          <input
            id="project-name"
            type="text"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder="Untitled project"
            className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 hover:border-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3">
          {(created || updated) && (
            <span className="text-[11px] leading-4 text-slate-400">
              {created && <>Created {created}</>}
              {created && updated && <> · </>}
              {updated && <>Updated {updated}</>}
            </span>
          )}
          <SaveIndicator
            state={saveState}
            savedAt={savedAt}
            title={saveError || undefined}
          />
          <button
            type="button"
            onClick={onSaveProject}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            Save Project
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            disabled={pdfBusy}
            aria-label="Download this project brief as a PDF"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-wait disabled:opacity-60"
          >
            {pdfBusy && (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5 animate-spin" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
              </svg>
            )}
            {pdfBusy ? 'Preparing PDF…' : 'Download PDF'}
          </button>
        </div>
      </div>

      {saveState === 'error' && saveError && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700"
        >
          {saveError}
        </p>
      )}
      {saveState === 'disabled' && (
        <p className="mt-2 text-xs leading-5 text-slate-500">
          This browser is blocking local storage, so the workspace will not survive a page
          refresh. Everything else works as normal.
        </p>
      )}
      {saveNotice && <p role="status" className="mt-2 text-xs font-medium text-emerald-700">{saveNotice}</p>}
      {pdfError && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700"
        >
          {pdfError}
        </p>
      )}
      {pdfDone && !pdfError && (
        <p role="status" className="mt-2 text-xs leading-5 text-emerald-700">
          {pdfDone}
        </p>
      )}
    </div>
  )
}
