import BackendIndicator from '../ui/BackendIndicator'

export default function Topbar({ title, onToggleMenu }) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onToggleMenu}
          aria-label="Open navigation"
          className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
            <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
          </svg>
        </button>

        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">BriefReady</p>
          <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">{title}</h1>
        </div>

        <div className="ml-auto flex items-center gap-3">
          <BackendIndicator />
        </div>
      </div>
    </header>
  )
}
