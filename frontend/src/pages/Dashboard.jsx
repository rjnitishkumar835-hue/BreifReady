import { useCallback, useState } from 'react'
import { NAV_SECTIONS } from '../navigation'
import Panel from '../components/ui/Panel'
import StatCard from '../components/ui/StatCard'
import AnalyseRequest from '../components/analysis/AnalyseRequest'
import { computeDashboardStats, loadProjects } from '../services/storage'

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Capture the request',
    text: 'Paste the client’s original words exactly as they arrived — no rewriting, no assumptions.',
  },
  {
    step: '02',
    title: 'Flag the gaps & conflicts',
    text: 'Deterministic rules extract stated items, flag vague wording, detect conflicts and potential dependencies, and draft prioritised questions.',
  },
  {
    step: '03',
    title: 'Approve the brief',
    text: 'Every flagged item is confirmed or corrected by a human before it becomes a requirement — then exported as JSON or PDF.',
  },
]

function formatShortDate(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function Dashboard({
  onNavigate,
  openProjectId = null,
  onProjectHandled,
}) {
  const [savedProjects, setSavedProjects] = useState(() => loadProjects())

  const handleProjectsChange = useCallback((nextProjects) => {
    setSavedProjects(nextProjects)
  }, [])

  const stats = computeDashboardStats(savedProjects)
  const statCards = [
    {
      label: 'Saved projects',
      value: String(stats.totalProjects),
      hint: stats.totalProjects === 0 ? 'Analyse a request to save your first brief.' : 'Stored locally in this browser.',
    },
    {
      label: 'Total requirements',
      value: String(stats.totalRequirements),
      hint: 'Extracted across all saved projects.',
    },
    {
      label: 'Open questions / gaps',
      value: String(stats.openQuestions),
      hint: 'Deduplicated clarification questions across projects.',
    },
    {
      label: 'Checklist resolved',
      value: stats.checklistTotal > 0 ? `${stats.checklistPercent}%` : '0%',
      hint: `${stats.checklistResolved} of ${stats.checklistTotal} items reviewed or completed.`,
    },
  ]

  const recentBriefs = savedProjects.slice(0, 5)

  return (
    <div className="space-y-6">
      {/* Intro */}
        <section className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-indigo-50/40 p-6 shadow-sm">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              Phase 5 · Requirements intelligence, clarity &amp; export
            </span>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
              Turn unclear requests into structured briefs.
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              BriefReady records what the client actually asked for, highlights conflicts,
              potential dependencies and missing information, and produces an editable project
              brief — so nothing is quietly assumed.
            </p>
            <p className="mt-4 border-l-2 border-indigo-500 pl-3 text-sm font-medium text-slate-900">
              “No guess should become a project requirement.”
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-stretch gap-3 sm:items-end">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('briefready:new-project'))}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 sm:w-auto"
            >
              New Brief
            </button>
            <p className="mt-2 text-center text-xs text-slate-500 sm:text-right">
              Starts a fresh project below
            </p>
          </div>
        </div>
      </section>

      {/* Live Stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((stat) => (
          <StatCard key={stat.label} {...stat} />
        ))}
      </div>

      {/* Workspace: analysis, brief, questions, checklist, storage & exports */}
      <AnalyseRequest
        onProjectsChange={handleProjectsChange}
        openProjectId={openProjectId}
        onProjectHandled={onProjectHandled}
      />

      {/* Two columns */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          title="Recent briefs"
          description="Your latest saved project briefs."
          actions={
            <button
              type="button"
              onClick={() => onNavigate(NAV_SECTIONS[1].id)}
              className="rounded-md px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
            >
              View all
            </button>
          }
        >
          {recentBriefs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">No briefs saved yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-500">
                Analyse a client request above to create your first structured brief.
              </p>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('briefready:new-project'))}
                className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                Create new brief
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentBriefs.map((project) => {
                const reqCount = project.workspace?.analysis?.extracted_requirements?.length ?? 0
                const qCount = project.workspace?.questions?.length ?? 0
                const conflictCount = project.workspace?.analysis?.conflicts?.length ?? 0
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent('briefready:open-project', { detail: { id: project.id } }),
                        )
                      }
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {project.name || 'Untitled project'}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Updated {formatShortDate(project.updatedAt)} · {reqCount} req · {qCount} questions
                          {conflictCount > 0 ? ` · ${conflictCount} conflict${conflictCount === 1 ? '' : 's'}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-indigo-600">Open</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel title="How BriefReady works" description="Three steps, zero assumptions.">
          <ol className="space-y-4">
            {HOW_IT_WORKS.map((item) => (
              <li key={item.step} className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-600">
                  {item.step}
                </span>
                <div>
                  <p className="text-sm font-medium text-slate-900">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
      </div>
    </div>
  )
}
