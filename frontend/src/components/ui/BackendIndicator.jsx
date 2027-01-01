import useBackendHealth from '../../hooks/useBackendHealth'

// Compact live connection indicator shown in the top bar.
export default function BackendIndicator() {
  const { status, refresh } = useBackendHealth()

  const config = {
    checking: { dot: 'bg-slate-400', label: 'Checking API…' },
    connected: { dot: 'bg-emerald-500', label: 'API connected' },
    error: { dot: 'bg-amber-500', label: 'API offline' },
  }[status]

  return (
    <button
      type="button"
      onClick={refresh}
      title="Re-check backend health"
      className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
    >
      <span className={`h-2 w-2 rounded-full ${config.dot}`} aria-hidden="true" />
      <span className="hidden sm:inline">{config.label}</span>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className={`h-3.5 w-3.5 ${status === 'checking' ? 'animate-spin' : ''}`}
        aria-hidden="true"
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
      </svg>
    </button>
  )
}
