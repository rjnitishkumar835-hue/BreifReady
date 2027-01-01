// Browser localStorage persistence for BriefReady projects (Phase 4).
//
// This is the ONLY module that touches localStorage. Components never call
// storage directly — they go through the AnalyseRequest container, which uses
// the functions exported here. The JSON backup format lives in backup.js,
// which builds and parses files but never reads or writes storage itself.
//
// Storage key is versioned (`briefready_projects_v1`). The stored payload is
// a small envelope:
//
//   {
//     "version": 1,
//     "activeProjectId": "prj_...",
//     "projects": [ { id, name, originalRequest, workspace,
//                     questionEdits, checklistStatuses,
//                     createdAt, updatedAt }, ... ]
//   }
//
// Rules enforced here:
//   - Stored data is validated before use; malformed entries are dropped
//     from the in-memory view (never trusted, never crashed on).
//   - Corrupt JSON or a missing key reads as "no projects" and is never
//     overwritten by a read (only an explicit save writes).
//   - Quota/unavailable errors are returned as structured results, not thrown
//     to the UI, so a storage failure can never break the application.
//   - Imports are planned first (planImport), confirmed by the user, then
//     written once — a failed import leaves existing projects untouched.
//   - Only workspace data is stored — no credentials, secrets or tokens.

export const STORAGE_KEY = 'briefready_projects_v1'
export const STORAGE_VERSION = 1

// Safety valve so a long-lived browser tab cannot exhaust the ~5 MB quota.
// The most recently updated projects are kept. Exported so the UI can warn
// before the limit is reached.
export const MAX_PROJECTS = 25

// Longest accepted project name (shared by the inline editors).
export const MAX_NAME_LENGTH = 80

const CHECKLIST_STATUSES = ['pending', 'reviewed', 'completed']

/** Structured storage failure — carries a machine code and a user message. */
export class StorageError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'StorageError'
    this.code = code // 'unavailable' | 'quota' | 'invalid'
  }
}

let availabilityCache // undefined until probed

/**
 * True when localStorage exists and accepts writes (some privacy modes
 * expose the object but throw on setItem). Result is memoised.
 */
export function isStorageAvailable() {
  if (availabilityCache !== undefined) return availabilityCache
  try {
    const probeKey = `${STORAGE_KEY}__probe`
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    availabilityCache = true
  } catch {
    availabilityCache = false
  }
  return availabilityCache
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Structural validation for the workspace portion of a project record.
 * Exported so the API layer can reject malformed backend responses with the
 * same rules used for stored data.
 *
 * Beyond collection types, this pins every field the renderers dereference
 * unconditionally (processing_status, project_overview, original_request,
 * section.items, checklist text). The backend schema requires them all, so
 * real data always passes — but a hand-edited or foreign record without them
 * is rejected here instead of blanking the app at render time.
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isValidWorkspace(workspace) {
  if (!isPlainObject(workspace)) return false
  const analysis = workspace.analysis
  if (!isPlainObject(analysis)) return false
  if (!Array.isArray(analysis.extracted_requirements)) return false
  if (
    !analysis.extracted_requirements.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.category === 'string' &&
        typeof item.requirement === 'string' &&
        typeof item.evidence === 'string',
    )
  ) {
    return false
  }
  if (!Array.isArray(analysis.vague_expressions)) return false
  if (
    !analysis.vague_expressions.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.expression === 'string' &&
        typeof item.reason === 'string' &&
        typeof item.evidence === 'string',
    )
  ) {
    return false
  }
  if (!Array.isArray(analysis.unspecified_information)) return false
  if (
    !analysis.unspecified_information.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.category === 'string' &&
        typeof item.note === 'string',
    )
  ) {
    return false
  }
  if (typeof analysis.original_request !== 'string') return false
  if (!isPlainObject(analysis.project_overview)) return false
  if (typeof analysis.project_overview.summary !== 'string') return false
  if (!isPlainObject(analysis.processing_status)) return false
  if (
    analysis.processing_status.status !== 'completed' &&
    analysis.processing_status.status !== 'failed'
  ) {
    return false
  }
  if (!Array.isArray(analysis.processing_status.warnings)) return false
  // Phase 5 optional fields: validate item shapes only when present so
  // existing Phase 4 saved projects and JSON backups remain valid.
  if (analysis.dependencies !== undefined) {
    if (!Array.isArray(analysis.dependencies)) return false
    if (
      !analysis.dependencies.every(
        (dep) =>
          isPlainObject(dep) &&
          typeof dep.id === 'string' &&
          typeof dep.dependency === 'string' &&
          typeof dep.evidence === 'string',
      )
    ) {
      return false
    }
  }
  if (analysis.conflicts !== undefined) {
    if (!Array.isArray(analysis.conflicts)) return false
    if (
      !analysis.conflicts.every(
        (conflict) =>
          isPlainObject(conflict) &&
          typeof conflict.id === 'string' &&
          typeof conflict.statement_a === 'string' &&
          typeof conflict.statement_b === 'string' &&
          typeof conflict.evidence_a === 'string' &&
          typeof conflict.evidence_b === 'string',
      )
    ) {
      return false
    }
  }
  if (!isPlainObject(workspace.brief) || !Array.isArray(workspace.brief.sections)) return false
  if (
    !workspace.brief.sections.every(
      (section) =>
        isPlainObject(section) &&
        typeof section.key === 'string' &&
        typeof section.title === 'string' &&
        typeof section.status === 'string' &&
        Array.isArray(section.items) &&
        section.items.every((item) => isPlainObject(item) && typeof item.text === 'string'),
    )
  ) {
    return false
  }
  if (!Array.isArray(workspace.questions)) return false
  if (
    !workspace.questions.every(
      (question) =>
        isPlainObject(question) &&
        typeof question.id === 'string' &&
        typeof question.question === 'string',
    )
  ) {
    return false
  }
  if (!Array.isArray(workspace.checklist)) return false
  if (
    !workspace.checklist.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.id === 'string' &&
        typeof item.text === 'string',
    )
  ) {
    return false
  }
  return true
}

/**
 * Structural validation for a stored project record. Anything that does not
 * match the expected shape is rejected so a corrupted entry can never reach
 * the workspace components.
 */
export function isValidProject(project) {
  if (!isPlainObject(project)) return false
  if (typeof project.id !== 'string' || project.id.length === 0) return false
  if (typeof project.name !== 'string') return false
  if (typeof project.originalRequest !== 'string' || project.originalRequest.length === 0) return false
  if (typeof project.createdAt !== 'string' || typeof project.updatedAt !== 'string') return false

  if (!isValidWorkspace(project.workspace)) return false

  if (project.questionEdits != null && !isPlainObject(project.questionEdits)) return false
  if (project.checklistStatuses != null && !isPlainObject(project.checklistStatuses)) return false
  return true
}

/** Parses the raw envelope. Returns null for missing/corrupt/foreign data. */
function parseStore(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null // corrupted JSON → treated as empty, left untouched
  }
  if (!parsed || typeof parsed !== 'object' || parsed.version !== STORAGE_VERSION) {
    return null // missing or foreign schema version → no migration yet
  }
  if (!Array.isArray(parsed.projects)) return null
  return {
    version: STORAGE_VERSION,
    activeProjectId: typeof parsed.activeProjectId === 'string' ? parsed.activeProjectId : null,
    // Only structurally valid records survive the read.
    projects: parsed.projects.filter(isValidProject),
  }
}

function readStore() {
  if (!isStorageAvailable()) return null
  let raw
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  return parseStore(raw)
}

function writeStore(store) {
  if (!isStorageAvailable()) {
    throw new StorageError('Browser storage is unavailable — changes are not being saved.', 'unavailable')
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch (error) {
    const name = error && error.name
    if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || error?.code === 22) {
      throw new StorageError('Browser storage is full — the latest change could not be saved.', 'quota')
    }
    throw new StorageError('Browser storage could not be written.', 'unavailable')
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Derive live dashboard metrics from saved projects without double-counting.
 *   - totalProjects:     number of valid saved projects
 *   - totalRequirements: sum of extracted_requirements across saved projects
 *   - openQuestions:     sum of clarification questions across saved projects
 *                        (each question already deduplicates its underlying
 *                        conflict, vague term, dependency, or missing gap)
 *   - checklistResolved: items marked "reviewed" or "completed" vs total items
 */
export function computeDashboardStats(projects) {
  const list = Array.isArray(projects) ? projects : []
  let totalRequirements = 0
  let openQuestions = 0
  let checklistTotal = 0
  let checklistResolved = 0

  for (const project of list) {
    const analysis = project?.workspace?.analysis
    const reqs = Array.isArray(analysis?.extracted_requirements)
      ? analysis.extracted_requirements.length
      : 0
    totalRequirements += reqs

    const questions = Array.isArray(project?.workspace?.questions)
      ? project.workspace.questions.length
      : 0
    openQuestions += questions

    const checklist = Array.isArray(project?.workspace?.checklist)
      ? project.workspace.checklist
      : []
    const statuses = project?.checklistStatuses ?? {}
    for (const item of checklist) {
      checklistTotal += 1
      const status = CHECKLIST_STATUSES.includes(statuses[item.id])
        ? statuses[item.id]
        : item.status
      if (status === 'reviewed' || status === 'completed') {
        checklistResolved += 1
      }
    }
  }

  return {
    totalProjects: list.length,
    totalRequirements,
    openQuestions,
    checklistTotal,
    checklistResolved,
    checklistPercent:
      checklistTotal > 0 ? Math.round((checklistResolved / checklistTotal) * 100) : 0,
  }
}

/** Generate a unique, human-scannable project id. */
export function newProjectId() {
  const stamp = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8)
  return `prj_${stamp}_${random}`
}

/**
 * The project to restore on application start: the explicitly active one if
 * it is still valid, otherwise the most recently updated valid project.
 * Returns null when nothing usable is stored.
 */
export function loadActiveProject() {
  const store = readStore()
  if (!store || store.projects.length === 0) return null

  const active = store.projects.find((project) => project.id === store.activeProjectId)
  if (active) return active

  return [...store.projects].sort(
    (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
  )[0]
}

/** All valid stored projects, newest first (read-only; never rewrites). */
export function loadProjects() {
  const store = readStore()
  if (!store) return []
  return [...store.projects].sort(
    (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
  )
}

/**
 * Upsert a project and mark it active. `updatedAt` is always refreshed here;
 * `createdAt` is preserved for existing records (and stamped for new ones),
 * so callers may omit it.
 *
 * Returns { ok: true, project } on success or
 *          { ok: false, code, message } on failure (never throws).
 */
export function saveProject(project) {
  if (!project || typeof project !== 'object' || typeof project.id !== 'string' || project.id.length === 0) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Refused to save an invalid project record — existing data was left untouched.',
    }
  }
  if (!isStorageAvailable()) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — changes are not being saved.',
    }
  }

  const store = readStore() ?? { version: STORAGE_VERSION, activeProjectId: null, projects: [] }
  const now = new Date().toISOString()
  const existing = store.projects.find((item) => item.id === project.id)
  const record = {
    ...project,
    name: typeof project.name === 'string' ? project.name : '',
    createdAt: (existing && existing.createdAt) || project.createdAt || now,
    updatedAt: now,
  }

  // Full structural validation runs on the merged record (the only shape we
  // ever write), so an incomplete candidate can never enter storage.
  if (!isValidProject(record)) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Refused to save an invalid project record — existing data was left untouched.',
    }
  }

  const index = store.projects.findIndex((item) => item.id === record.id)
  if (index >= 0) store.projects[index] = record
  else store.projects.push(record)

  store.projects.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
  if (store.projects.length > MAX_PROJECTS) {
    store.projects = store.projects.slice(0, MAX_PROJECTS)
  }
  store.activeProjectId = record.id

  try {
    writeStore(store)
  } catch (error) {
    return {
      ok: false,
      code: error instanceof StorageError ? error.code : 'unavailable',
      message: error instanceof StorageError ? error.message : 'Browser storage could not be written.',
    }
  }
  return { ok: true, project: record }
}

/**
 * Apply persisted statuses onto a freshly loaded checklist. Unknown ids and
 * invalid status values are ignored (the item keeps its server value).
 */
export function applyChecklistStatuses(checklist, statuses) {
  if (!Array.isArray(checklist)) return []
  if (!statuses || typeof statuses !== 'object') return checklist
  return checklist.map((item) => {
    const status = statuses[item.id]
    if (CHECKLIST_STATUSES.includes(status) && status !== item.status) {
      return { ...item, status }
    }
    return item
  })
}

// ---------------------------------------------------------------------------
// Project management (Phase 4)
// ---------------------------------------------------------------------------

function newestFirst(a, b) {
  return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
}

function storageFailure(error) {
  if (error instanceof StorageError) return { code: error.code, message: error.message }
  return { code: 'unavailable', message: 'Browser storage could not be written.' }
}

/**
 * Read the store for mutations: returns null only when storage itself is
 * unusable; a missing or corrupt payload reads as an empty store so id-based
 * lookups can report "not found" honestly.
 */
function readStoreOrEmpty() {
  if (!isStorageAvailable()) return null
  return readStore() ?? { version: STORAGE_VERSION, activeProjectId: null, projects: [] }
}

/**
 * Load one project by id and mark it the active project (best-effort — a
 * failed marker write never blocks opening). Returns { ok, project }.
 */
export function openProject(id) {
  const store = readStoreOrEmpty()
  if (!store) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — saved projects cannot be opened.',
    }
  }
  const project = store.projects.find((item) => item.id === id)
  if (!project) {
    return { ok: false, code: 'not_found', message: 'That project no longer exists in this browser.' }
  }
  if (store.activeProjectId !== id) {
    store.activeProjectId = id
    try {
      writeStore(store) // best-effort: opening still succeeds if this fails
    } catch {
      /* active marker is cosmetic — ignore */
    }
  }
  return { ok: true, project }
}

/**
 * Delete exactly one project. The active pointer moves to the most recently
 * updated remaining project (or null when none remain). Only the matching id
 * is removed; a failed write leaves all data untouched.
 *
 * Returns { ok, activeProjectId } or { ok: false, code, message }.
 */
export function deleteProject(id) {
  const store = readStoreOrEmpty()
  if (!store) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — projects cannot be deleted.',
    }
  }
  const index = store.projects.findIndex((item) => item.id === id)
  if (index === -1) {
    return { ok: false, code: 'not_found', message: 'That project no longer exists in this browser.' }
  }

  const remaining = store.projects.filter((item) => item.id !== id)
  const activeProjectId =
    store.activeProjectId === id ? (remaining[0]?.id ?? null) : store.activeProjectId
  const nextStore = { ...store, projects: remaining, activeProjectId }

  try {
    writeStore(nextStore)
  } catch (error) {
    return { ok: false, ...storageFailure(error) }
  }
  return { ok: true, activeProjectId, deleted: store.projects[index] }
}

/** Remove every saved project after the caller has obtained confirmation. */
export function clearProjects() {
  const store = readStoreOrEmpty()
  if (!store) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — projects could not be cleared.',
    }
  }
  try {
    writeStore({ version: STORAGE_VERSION, activeProjectId: null, projects: [] })
    return { ok: true, deleted: store.projects.length }
  } catch (error) {
    return { ok: false, ...storageFailure(error) }
  }
}

/** Rename one project without touching the active pointer or any other record. */
export function renameProject(id, name) {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed) {
    return { ok: false, code: 'invalid', message: 'A project name cannot be empty.' }
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      code: 'invalid',
      message: `Project names are limited to ${MAX_NAME_LENGTH} characters.`,
    }
  }
  const store = readStoreOrEmpty()
  if (!store) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — projects cannot be renamed.',
    }
  }
  const index = store.projects.findIndex((item) => item.id === id)
  if (index === -1) {
    return { ok: false, code: 'not_found', message: 'That project no longer exists in this browser.' }
  }

  const record = { ...store.projects[index], name: trimmed, updatedAt: new Date().toISOString() }
  if (!isValidProject(record)) {
    return { ok: false, code: 'invalid', message: 'That rename would produce an invalid record.' }
  }
  store.projects[index] = record
  store.projects.sort(newestFirst)

  try {
    writeStore(store)
  } catch (error) {
    return { ok: false, ...storageFailure(error) }
  }
  return { ok: true, project: record }
}

// ---------------------------------------------------------------------------
// JSON backup import (Phase 4)
// ---------------------------------------------------------------------------

const NAME_SUFFIX = ' (imported)'

/** First free name: base, base (imported), base (imported 2), … */
function uniqueImportedName(base, taken) {
  const root = base.slice(0, MAX_NAME_LENGTH - NAME_SUFFIX.length - 4) || 'Untitled project'
  let candidate = `${root}${NAME_SUFFIX}`
  let counter = 2
  while (taken.has(candidate)) {
    const suffix = ` (imported ${counter})`
    candidate = `${root}${suffix}`.slice(0, MAX_NAME_LENGTH)
    counter += 1
  }
  return candidate
}

/**
 * Pure planning step for an import: decides what WOULD happen without
 * writing anything, so the UI can show a preview and ask for confirmation.
 *
 * Rules: existing projects are never overwritten (duplicate ids are skipped),
 * conflicting names are renamed, invalid records are skipped and the result
 * is capped at MAX_PROJECTS keeping the newest incoming records.
 *
 * Returns { accepted, duplicates, renamed, invalid, overflow }.
 */
export function planImport(existing, incoming) {
  const existingIds = new Set(existing.map((item) => item.id))
  const takenNames = new Set(existing.map((item) => item.name))
  const seenIds = new Set()

  let duplicates = 0
  let renamed = 0
  let invalid = 0
  const fresh = []

  for (const candidate of Array.isArray(incoming) ? incoming : []) {
    if (!isValidProject(candidate)) {
      invalid += 1
      continue
    }
    if (existingIds.has(candidate.id) || seenIds.has(candidate.id)) {
      duplicates += 1
      continue
    }
    seenIds.add(candidate.id)

    let name = candidate.name
    if (takenNames.has(name)) {
      name = uniqueImportedName(name, takenNames)
      renamed += 1
    }
    takenNames.add(name)
    fresh.push(name === candidate.name ? candidate : { ...candidate, name })
  }

  // Keep existing projects and as many new ones as fit — newest incoming
  // first — so the cap never silently drops data the user already had.
  fresh.sort(newestFirst)
  const capacity = Math.max(0, MAX_PROJECTS - existing.length)
  const accepted = fresh.slice(0, capacity)
  const overflow = fresh.length - accepted.length

  return { accepted, duplicates, renamed, invalid, overflow }
}

/**
 * Atomically merge imported project records into storage. All planning rules
 * are re-applied against the current store, so a preview that has gone stale
 * can never overwrite data. The write happens once at the end — if it fails,
 * existing projects are untouched (localStorage setItem is atomic).
 *
 * Returns { ok, imported, duplicates, renamed, invalid, overflow, total }.
 */
export function importProjects(incoming) {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return { ok: false, code: 'invalid', message: 'The backup contains no projects to import.' }
  }
  if (!isStorageAvailable()) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Browser storage is unavailable — nothing can be imported.',
    }
  }

  const store = readStore() ?? { version: STORAGE_VERSION, activeProjectId: null, projects: [] }
  const plan = planImport(store.projects, incoming)

  if (plan.accepted.length > 0) {
    store.projects = [...store.projects, ...plan.accepted].sort(newestFirst)
    if (store.projects.length > MAX_PROJECTS) {
      store.projects = store.projects.slice(0, MAX_PROJECTS)
    }
    if (!store.projects.some((item) => item.id === store.activeProjectId)) {
      store.activeProjectId = store.projects[0]?.id ?? null
    }
    try {
      writeStore(store)
    } catch (error) {
      return { ok: false, ...storageFailure(error) }
    }
  }

  return {
    ok: true,
    imported: plan.accepted.length,
    duplicates: plan.duplicates,
    renamed: plan.renamed,
    invalid: plan.invalid,
    overflow: plan.overflow,
    total: store.projects.length,
  }
}
