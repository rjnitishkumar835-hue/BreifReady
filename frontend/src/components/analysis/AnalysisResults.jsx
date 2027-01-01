import Panel from '../ui/Panel'
import Evidence from './Evidence'

// Display labels for the backend's fixed category vocabulary, in report order.
export const CATEGORY_LABELS = {
  project_type: 'Project type',
  pages_or_sections: 'Pages / sections',
  features_and_functionality: 'Features & functionality',
  design_requirements: 'Design requirements',
  deadline_and_time_constraints: 'Deadline & time constraints',
  budget_and_pricing: 'Budget & pricing',
  content_requirements: 'Content requirements',
  responsibilities: 'Client / developer responsibilities',
  technical_constraints: 'Technical constraints',
  other_deliverables: 'Other deliverables',
}

const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS)

function CountPill({ label, value, tone }) {
  const tones = {
    indigo: 'bg-indigo-50 text-indigo-700',
    amber: 'bg-amber-50 text-amber-700',
    slate: 'bg-slate-100 text-slate-600',
  }
  return (
    <div className={`rounded-lg px-3 py-2 ${tones[tone]}`}>
      <p className="text-lg font-semibold leading-tight">{value}</p>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</p>
    </div>
  )
}

// Renders the structured analysis returned by POST /api/analyse.
export default function AnalysisResults({ result }) {
  const {
    original_request,
    project_overview,
    extracted_requirements,
    vague_expressions,
    unspecified_information,
    processing_status,
    dependencies = [],
    conflicts = [],
  } = result

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    items: extracted_requirements.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0)

  return (
    <Panel
      title="Analysis results"
      description="Extracted strictly from the submitted request — every item shows its supporting evidence."
      actions={
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
            processing_status.status === 'completed'
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-700'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              processing_status.status === 'completed' ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          {processing_status.status === 'completed' ? 'Completed' : 'Failed'}
        </span>
      }
    >
      {/* Counts */}
      <div className="grid grid-cols-3 gap-3">
        <CountPill label="Requirements" value={processing_status.requirements_extracted} tone="indigo" />
        <CountPill label="Vague terms" value={processing_status.vague_expressions_found} tone="amber" />
        <CountPill label="Not stated" value={processing_status.unspecified_categories} tone="slate" />
      </div>

      {/* Warnings */}
      {processing_status.warnings.length > 0 && (
        <ul className="mt-4 space-y-2">
          {processing_status.warnings.map((warning) => (
            <li
              key={warning}
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800"
            >
              {warning}
            </li>
          ))}
        </ul>
      )}

      {/* Overview */}
      <div className="mt-5 rounded-lg bg-slate-50 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Project overview</h3>
          {project_overview.project_type ? (
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
              {project_overview.project_type}
            </span>
          ) : (
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-500 ring-1 ring-inset ring-slate-200">
              Type not stated
            </span>
          )}
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-600">{project_overview.summary}</p>
        <Evidence text={project_overview.project_type_evidence} />
      </div>

      {/* Extracted requirements */}
      <div className="mt-5">
        <h3 className="text-sm font-semibold text-slate-900">Extracted requirements</h3>
        {grouped.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-xs leading-5 text-slate-500">
            Nothing explicit was found in this request. Try pasting the client's full message.
          </p>
        ) : (
          <div className="mt-3 space-y-5">
            {grouped.map((group) => (
              <div key={group.category}>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
                  {CATEGORY_LABELS[group.category]}
                </h4>
                <ul className="mt-2 space-y-3">
                  {group.items.map((item, index) => (
                    <li key={`${group.category}-${index}`} className="rounded-lg border border-slate-200 p-3">
                      <p className="text-sm leading-6 text-slate-800">{item.requirement}</p>
                      <Evidence text={item.evidence} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vague expressions */}
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-slate-900">
          Vague expressions
          <span className="ml-2 text-xs font-normal text-slate-500">
            wording kept exactly as written
          </span>
        </h3>
        {vague_expressions.length === 0 ? (
          <p className="mt-2 text-xs leading-5 text-slate-500">
            No known vague expressions were detected.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {vague_expressions.map((item) => (
              <li key={item.expression} className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-900">
                    “{item.expression}”
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-5 text-slate-600">{item.reason}</p>
                <Evidence text={item.evidence} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Unresolved conflicts (Phase 5) */}
      {conflicts.length > 0 && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-red-900">
              Unresolved conflicts
            </h3>
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-800">
              {conflicts.length} · requires client confirmation
            </span>
          </div>
          <ul className="mt-3 space-y-3">
            {conflicts.map((conflict) => (
              <li key={conflict.id} className="rounded-lg border border-red-200 bg-red-50/50 p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
                    {conflict.priority ?? 'high'} priority
                  </span>
                  <span className="text-xs font-medium capitalize text-red-800">
                    {String(conflict.category ?? 'conflict').replace(/_/g, ' ')} conflict
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-700">{conflict.explanation}</p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-md border border-red-200/80 bg-white p-2.5">
                    <p className="text-xs font-semibold text-slate-800">“{conflict.statement_a}”</p>
                    <Evidence text={conflict.evidence_a} />
                  </div>
                  <div className="rounded-md border border-red-200/80 bg-white p-2.5">
                    <p className="text-xs font-semibold text-slate-800">“{conflict.statement_b}”</p>
                    <Evidence text={conflict.evidence_b} />
                  </div>
                </div>
                {conflict.resolution_question && (
                  <p className="mt-2 text-xs font-medium text-red-900">
                    Question: {conflict.resolution_question}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Potential dependencies (Phase 5 — never confirmed requirements) */}
      {dependencies.length > 0 && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Potential dependencies
            </h3>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
              {dependencies.length} · not confirmed
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Related decisions triggered by stated items. These are suggestions to confirm with the
            client — never confirmed requirements.
          </p>
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {dependencies.map((dep) => (
              <li key={dep.id} className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    To be confirmed
                  </span>
                  <span className="text-[11px] font-medium text-slate-400">
                    Trigger: “{dep.trigger}”
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium text-slate-800">{dep.dependency}</p>
                <p className="mt-1 text-xs leading-5 text-slate-600">{dep.reason}</p>
                <Evidence text={dep.evidence} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Unspecified information */}
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-slate-900">Not stated in the request</h3>
        {unspecified_information.length === 0 ? (
          <p className="mt-2 text-xs leading-5 text-slate-500">
            Every category has at least one stated item.
          </p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {unspecified_information.map((item) => (
              <li key={item.category} className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-800">
                  {CATEGORY_LABELS[item.category]}
                </p>
                <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.note}</p>
                <p className="mt-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Evidence: unavailable — nothing stated
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Original request, kept verbatim for verification */}
      <details className="mt-6 rounded-lg border border-slate-200">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700 hover:text-slate-900">
          View original request ({original_request.length.toLocaleString()} characters)
        </summary>
        <p className="border-t border-slate-100 px-4 py-3 text-sm leading-6 text-slate-600">
          {original_request}
        </p>
      </details>
    </Panel>
  )
}
