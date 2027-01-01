// Central API access layer. All calls go through the Vite dev proxy ("/api"),
// so the browser never needs to know the backend origin during development.
const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'
const DEFAULT_TIMEOUT_MS = 5000
const ANALYSIS_TIMEOUT_MS = 20000

// Pull the most useful message out of an error response body.
async function extractErrorMessage(response) {
  const fallback = `Request failed (${response.status} ${response.statusText})`
  try {
    const data = await response.json()
    if (Array.isArray(data?.errors) && data.errors.length > 0) {
      const prefix = typeof data.message === 'string' ? `${data.message}: ` : ''
      return `${prefix}${data.errors[0].message}`
    }
    if (typeof data?.message === 'string') return data.message
    if (typeof data?.detail === 'string') return data.detail
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      return data.detail.map((item) => item.msg).join('; ')
    }
  } catch {
    // Body was not JSON — fall through to the generic message.
  }
  return fallback
}

async function request(path, { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    if (!response.ok) {
      const error = new Error(await extractErrorMessage(response))
      error.status = response.status
      throw error
    }

    return await response.json()
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Backend did not respond in time')
    }
    if (error instanceof TypeError) {
      throw new Error('Backend is unreachable — is it running?')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** GET /api/health — verifies the FastAPI backend is up. */
export function getHealth(options) {
  return request('/health', options)
}

/** POST /api/analyse — runs the rule-based request analysis engine. */
export function analyseRequest(message, options = {}) {
  return request('/analyse', {
    method: 'POST',
    body: { message },
    timeoutMs: ANALYSIS_TIMEOUT_MS,
    ...options,
  })
}

/** POST /api/brief — Phase 3 workspace: analysis + brief + questions + checklist. */
export function generateBrief(message, options = {}) {
  return request('/brief', {
    method: 'POST',
    body: { message },
    timeoutMs: ANALYSIS_TIMEOUT_MS,
    ...options,
  })
}

/** POST /api/checklist — applies status updates; text and evidence come
 *  back untouched from the server's own regeneration. */
export function updateChecklist(message, updates, options = {}) {
  return request('/checklist', {
    method: 'POST',
    body: { message, updates },
    timeoutMs: ANALYSIS_TIMEOUT_MS,
    ...options,
  })
}
