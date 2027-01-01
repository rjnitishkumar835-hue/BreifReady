// Shared evidence quote block: every extracted item shows the exact phrase
// it came from. `text` is always a verbatim substring of the original
// request — never a generated paraphrase.
export default function Evidence({ text, label = 'Evidence (exact quote from the request)' }) {
  if (!text) return null
  return (
    <figure className="mt-1.5 border-l-2 border-indigo-200 pl-3">
      <figcaption className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </figcaption>
      <blockquote className="text-xs italic leading-5 text-slate-600">“{text}”</blockquote>
    </figure>
  )
}
