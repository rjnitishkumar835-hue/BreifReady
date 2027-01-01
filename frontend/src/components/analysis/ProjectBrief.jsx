import Evidence from './Evidence'

// Renders the twelve-section project brief from POST /api/brief.
// Sections without stated information display exactly "To be confirmed" —
// the engine never fills a gap with invented content.
export default function ProjectBrief({ brief }) {
  const confirmedCount = brief.sections.filter((section) => section.status === 'confirmed').length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-4 py-3">
        <p className="text-xs leading-5 text-slate-600">
          Built only from the submitted request. Missing information reads{' '}
          <span className="font-semibold text-slate-800">“To be confirmed”</span> — never an
          assumption.
        </p>
        <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
          {confirmedCount} of {brief.sections.length} sections stated
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {brief.sections.map((section) => (
          <section
            key={section.key}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">{section.title}</h3>
              {section.status === 'confirmed' ? (
                <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Stated
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500">
                  To be confirmed
                </span>
              )}
            </div>

            {section.status === 'to_be_confirmed' ? (
              <p className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm font-medium italic text-slate-500">
                {section.display}
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {section.items.map((item, index) => (
                  <li key={`${section.key}-${index}`} className="rounded-lg border border-slate-200 p-3">
                    <p className="text-sm leading-6 text-slate-800">{item.text}</p>
                    <Evidence text={item.evidence} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
