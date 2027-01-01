// Controlled tab bar for the Phase 3 workspace. Counts come from the
// server response so the badges always match the data shown.
const TABS = [
  { id: 'analysis', label: 'Analysis' },
  { id: 'brief', label: 'Project Brief' },
  { id: 'questions', label: 'Client Questions' },
  { id: 'checklist', label: 'Requirements Checklist' },
]

export default function WorkspaceTabs({ active, onChange, counts }) {
  return (
    <div
      role="tablist"
      aria-label="Analysis workspace"
      className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
    >
      {TABS.map((tab) => {
        const isActive = active === tab.id
        const count = counts[tab.id]
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:text-sm ${
              isActive
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {tab.label}
            {count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  isActive ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
