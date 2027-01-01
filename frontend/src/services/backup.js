// JSON backup format for BriefReady (Phase 4).
//
// Pure file-format logic: builds export files and parses/validates import
// files. This module never touches localStorage — storage.js owns that
// (planImport/importProjects there apply the merge rules).
//
// Export file shape:
//   {
//     "schema": "briefready-backup",
//     "version": 1,                       // storage schema version
//     "exportedAt": "2026-12-31T…Z",
//     "projects": [ …full project records… ]
//   }

import { MAX_PROJECTS, STORAGE_VERSION, isValidProject } from './storage.js'

export const BACKUP_SCHEMA = 'briefready-backup'
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024 // sanity ceiling for a ~25-project file

/** Build the exportable envelope for a list of valid project records. */
export function buildBackup(projects) {
  return {
    schema: BACKUP_SCHEMA,
    version: STORAGE_VERSION,
    exportedAt: new Date().toISOString(),
    projects: Array.isArray(projects) ? projects : [],
  }
}

/** Meaningful, sortable filename: BriefReady_Backup_YYYY-MM-DD.json */
export function backupFilename(date = new Date()) {
  const day = date.toISOString().slice(0, 10)
  return `BriefReady_Backup_${day}.json`
}

/**
 * Parse and validate a backup file.
 *
 * Returns on success:
 *   { ok: true, projects, invalid, total }
 *     - projects: structurally valid records only
 *     - invalid:  entries that were rejected
 *     - total:    entries in the file
 * Returns on failure:
 *   { ok: false, code: 'empty' | 'malformed' | 'version' | 'not_backup' | 'unreadable',
 *     message }  — never throws.
 */
export function parseBackup(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, code: 'empty', message: 'The selected file is empty.' }
  }

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      ok: false,
      code: 'malformed',
      message: 'That file is not valid JSON — it may be corrupted or not a BriefReady backup.',
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'malformed',
      message: 'That file does not contain a BriefReady backup object.',
    }
  }

  if (parsed.schema !== undefined && parsed.schema !== BACKUP_SCHEMA) {
    return {
      ok: false,
      code: 'not_backup',
      message: 'That file is not a BriefReady backup (wrong schema marker).',
    }
  }

  if (parsed.version !== STORAGE_VERSION) {
    const found = parsed.version === undefined ? 'missing' : JSON.stringify(parsed.version)
    return {
      ok: false,
      code: 'version',
      message: `Unsupported backup schema version ${found} — this app reads version ${STORAGE_VERSION}.`,
    }
  }

  if (!Array.isArray(parsed.projects)) {
    return {
      ok: false,
      code: 'malformed',
      message: 'That backup has no "projects" list.',
    }
  }

  const projects = []
  let invalid = 0
  for (const entry of parsed.projects) {
    if (isValidProject(entry)) projects.push(entry)
    else invalid += 1
  }

  if (parsed.projects.length > 0 && projects.length === 0) {
    return {
      ok: false,
      code: 'unreadable',
      message: 'The backup contains no readable BriefReady projects.',
    }
  }

  return { ok: true, projects, invalid, total: parsed.projects.length }
}

/** Human-readable one-line summary of an import preview. */
export function describeImportPlan(plan) {
  const parts = []
  if (plan.accepted.length > 0) parts.push(`${plan.accepted.length} new`)
  if (plan.duplicates > 0) parts.push(`${plan.duplicates} duplicate id skipped`)
  if (plan.renamed > 0) parts.push(`${plan.renamed} renamed`)
  if (plan.invalid > 0) parts.push(`${plan.invalid} unreadable skipped`)
  if (plan.overflow > 0) parts.push(`${plan.overflow} over the ${MAX_PROJECTS}-project limit skipped`)
  return parts.length > 0 ? parts.join(' · ') : 'nothing to import'
}
