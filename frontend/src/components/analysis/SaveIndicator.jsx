// Small pill showing the persistence state: Saving… / Saved / Save failed /
// Saving disabled. Purely presentational — state lives in the container.
const STATES = {
  saving: {
    label: 'Saving…',
    classes: 'bg-amber-50 text-amber-700 ring-amber-200',
    dot: 'bg-amber-500 animate-pulse',
  },
  saved: {
    label: 'Saved',
    classes: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    dot: 'bg-emerald-500',
  },
  error: {
    label: 'Save failed',
    classes: 'bg-red-50 text-red-700 ring-red-200',
    dot: 'bg-red-500',
  },
  disabled: {
    label: 'Saving disabled',
    classes: 'bg-slate-100 text-slate-500 ring-slate-200',
    dot: 'bg-slate-400',
  },
  idle: {
    label: 'Not saved yet',
    classes: 'bg-slate-100 text-slate-500 ring-slate-200',
    dot: 'bg-slate-400',
  },
}

function formatTime(iso) {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export default function SaveIndicator({ state = 'idle', savedAt = null, title }) {
  const config = STATES[state] ?? STATES.idle
  const time = state === 'saved' ? formatTime(savedAt) : null

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${config.classes}`}
      title={title}
      aria-live="polite"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} aria-hidden="true" />
      {config.label}
      {time && <span className="font-medium opacity-70">· {time}</span>}
    </span>
  )
}
