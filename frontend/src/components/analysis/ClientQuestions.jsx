import { useState } from 'react'
import Evidence from './Evidence'
import { CATEGORY_LABELS } from './AnalysisResults'

const PRIORITY_STYLES = {
  high: 'bg-red-50 text-red-700 ring-red-200',
  medium: 'bg-amber-50 text-amber-700 ring-amber-200',
  low: 'bg-slate-100 text-slate-600 ring-slate-200',
}

const PRIORITY_HINTS = {
  high: 'Impacts scope, budget or timeline',
  medium: 'Affects planning',
  low: 'Clarifies wording',
}

const SOURCE_LABELS = {
  missing: 'Missing information',
  unclear: 'Unclear wording',
}

// Clarification questions generated from unclear and missing information.
// These are questions FOR the client — never confirmed requirements.
// Edited text is owned by the container (persisted to storage); this
// component keeps only view state (editing/copy feedback).
export default function ClientQuestions({ questions, edits = {}, onEditChange, onEditReset }) {
  const [editingId, setEditingId] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [copyError, setCopyError] = useState(null)

  const textOf = (question) => edits[question.id] ?? question.question

  const handleEdit = (question) => {
    setEditingId((current) => (current === question.id ? null : question.id))
    setCopyError(null)
  }

  const handleDraftChange = (question, value) => {
    onEditChange(question.id, value)
  }

  const handleCopy = async (question) => {
    const text = textOf(question)
    let copied = false
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch {
      // Fallback for contexts where the async clipboard API is unavailable.
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        copied = document.execCommand('copy')
        document.body.removeChild(area)
      } catch {
        copied = false
      }
    }

    if (copied) {
      setCopiedId(question.id)
      setCopyError(null)
      setTimeout(() => setCopiedId((current) => (current === question.id ? null : current)), 2000)
    } else {
      setCopyError('Copying failed — select the question text and copy it manually.')
    }
  }

  if (questions.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center">
        <p className="text-sm font-medium text-slate-700">No clarification needed</p>
        <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">
          Every required category was stated clearly enough to proceed without questions.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-indigo-50 px-4 py-3">
        <p className="text-xs leading-5 text-indigo-800">
          <span className="font-semibold">Questions, not requirements.</span> Each item asks the
          client to confirm missing or unclear information — none of it is part of the brief yet.
        </p>
        <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
          {questions.length} question{questions.length === 1 ? '' : 's'}
        </span>
      </div>

      {copyError && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {copyError}
        </p>
      )}

      <ol className="space-y-3">
        {questions.map((question, index) => {
          const isEditing = editingId === question.id
          const isCopied = copiedId === question.id
          const currentText = textOf(question)
          const isEdited = currentText !== question.question

          return (
            <li key={question.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600">
                  {index + 1}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${PRIORITY_STYLES[question.priority]}`}
                  title={PRIORITY_HINTS[question.priority]}
                >
                  {question.priority} priority
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                  {SOURCE_LABELS[question.source]}
                </span>
                <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  {CATEGORY_LABELS[question.category] ?? question.category}
                </span>
                {isEdited && (
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                    Edited
                  </span>
                )}
              </div>

              {isEditing ? (
                <textarea
                  value={currentText}
                  onChange={(event) => handleDraftChange(question, event.target.value)}
                  rows={3}
                  aria-label={`Edit question ${index + 1}`}
                  className="mt-3 w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-6 text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
              ) : (
                <p className="mt-3 text-sm leading-6 text-slate-800">{currentText}</p>
              )}

              <p className="mt-2 text-xs leading-5 text-slate-500">
                <span className="font-medium text-slate-600">Why we ask:</span> {question.basis}
              </p>

              <Evidence text={question.evidence} label="Asked because of this exact wording" />

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleEdit(question)}
                  className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  {isEditing ? 'Done editing' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(question)}
                  className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  {isCopied ? 'Copied ✓' : 'Copy'}
                </button>
                {isEdited && (
                  <button
                    type="button"
                    onClick={() => onEditReset(question.id)}
                    className="text-xs font-medium text-slate-400 hover:text-slate-600"
                  >
                    Reset to original
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
