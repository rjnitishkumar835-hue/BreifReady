// Presentational form for submitting a client project request.
// Validation and API calls live in the AnalyseRequest container.
export default function RequestForm({
  value,
  onChange,
  onSubmit,
  loading,
  error,
  maxLength,
  onClear,
}) {
  const count = value.length
  const nearLimit = count >= maxLength * 0.9

  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor="client-request" className="block text-sm font-medium text-slate-700">
        Client project request
      </label>
      <textarea
        id="client-request"
        name="client-request"
        rows={8}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={maxLength}
        placeholder="Paste the client's request exactly as they wrote it, e.g. “We need a website for our bakery with a home page and contact form, ready by March, budget around $2000.”"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? 'client-request-error' : undefined}
        className="mt-2 w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm leading-6 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
      />

      <div className="mt-2 flex items-center justify-between gap-3">
        <p
          className={`text-xs ${nearLimit ? 'font-medium text-amber-600' : 'text-slate-500'}`}
          aria-live="polite"
        >
          {count.toLocaleString()} / {maxLength.toLocaleString()} characters
        </p>
        {value.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs font-medium text-slate-500 hover:text-slate-700"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <p
          id="client-request-error"
          role="alert"
          className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading && (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              className="h-4 w-4 animate-spin"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
            </svg>
          )}
          {loading ? 'Analysing…' : 'Analyse request'}
        </button>
        <p className="text-xs text-slate-500">
          Rule-based analysis engine — no AI or invented results.
        </p>
      </div>
    </form>
  )
}
