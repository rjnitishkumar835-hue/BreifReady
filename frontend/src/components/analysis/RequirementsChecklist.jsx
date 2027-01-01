import Evidence from './Evidence'
import { CATEGORY_LABELS } from './AnalysisResults'

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'completed', label: 'Completed' },
]

const GROUPS = [
  {
    key: 'confirmed',
    title: 'Confirmed requirements',
    hint: 'Explicitly stated and supported by original evidence.',
    styles: 'border-emerald-200 bg-emerald-50/40',
    badge: 'bg-emerald-100 text-emerald-800',
  },
  {
    key: 'unclear',
    title: 'Unclear — needs client confirmation',
    hint: 'Contains vague or ambiguous wording. Not confirmed until the client answers.',
    styles: 'border-amber-200 bg-amber-50/40',
    badge: 'bg-amber-100 text-amber-800',
  },
  {
    key: 'missing',
    title: 'Missing — needs client input',
    hint: 'Not stated in the original request. Evidence stays unavailable.',
    styles: 'border-slate-200 bg-slate-50',
    badge: 'bg-slate-200 text-slate-700',
  },
]

// Editable checklist. Only the status is mutable: changing it never alters
// the original text or evidence (the server regenerates both unchanged).
export default function RequirementsChecklist({ items, busy, error, onStatusChange }) {
  const resolved = items.filter((item) => item.status !== 'pending').length
  const total = items.length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-4 py-3">
        <p className="text-xs leading-5 text-slate-600">
          Mark items as you confirm them.{' '}
          <span className="font-semibold text-slate-800">
            Text and evidence never change
          </span>{' '}
          when a status changes — evidence is preserved exactly as the client wrote it.
        </p>
        <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
          {resolved} of {total} resolved
        </span>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {error}
        </p>
      )}

      <div className="space-y-5">
        {GROUPS.map((group) => {
          const groupItems = items.filter((item) => item.classification === group.key)
          if (groupItems.length === 0) return null

          return (
            <section key={group.key} className={`rounded-xl border p-4 ${group.styles}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">{group.title}</h3>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${group.badge}`}>
                  {groupItems.length}
                </span>
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-500">{group.hint}</p>

              <ul className="mt-3 space-y-3">
                {groupItems.map((item) => (
                  <li key={item.id} className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                            {CATEGORY_LABELS[item.category] ?? item.category}
                          </span>
                        </div>
                        <p className="mt-1 text-sm leading-6 text-slate-800">{item.text}</p>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{item.reason}</p>
                        <Evidence
                          text={item.evidence}
                          label={
                            item.evidence
                              ? 'Evidence (exact quote — unchanged by status)'
                              : undefined
                          }
                        />
                        {!item.evidence && (
                          <p className="mt-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                            Evidence: unavailable — nothing stated
                          </p>
                        )}
                      </div>

                      <div
                        className="flex shrink-0 rounded-lg border border-slate-200 p-0.5"
                        role="group"
                        aria-label={`Status for ${item.text.slice(0, 40)}`}
                      >
                        {STATUS_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            disabled={busy === item.id}
                            onClick={() => onStatusChange(item.id, option.value)}
                            className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                              item.status === option.value
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-500 hover:bg-slate-100'
                            }`}
                            aria-pressed={item.status === option.value}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}
