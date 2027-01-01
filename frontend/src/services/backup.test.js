// JSON backup tests: export shape, filename, import validation and the
// import-plan summary (Phase 4).
import { describe, expect, it } from 'vitest'
import {
  BACKUP_SCHEMA,
  backupFilename,
  buildBackup,
  describeImportPlan,
  parseBackup,
} from './backup'
import { STORAGE_VERSION } from './storage'
import { makeProject } from '../test/fixtures'

describe('buildBackup', () => {
  it('produces a versioned envelope carrying every project field', () => {
    const projects = [makeProject('prj_1', 'One'), makeProject('prj_2', 'Two')]
    const backup = buildBackup(projects)

    expect(backup.schema).toBe(BACKUP_SCHEMA)
    expect(backup.version).toBe(STORAGE_VERSION)
    expect(backup.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(backup.projects).toHaveLength(2)
    expect(backup.projects[0]).toMatchObject({
      id: 'prj_1',
      name: 'One',
      originalRequest: expect.any(String),
      workspace: expect.objectContaining({ brief: expect.any(Object) }),
      questionEdits: expect.any(Object),
      checklistStatuses: expect.any(Object),
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
  })

  it('tolerates a non-array input', () => {
    expect(buildBackup(null).projects).toEqual([])
  })
})

describe('backupFilename', () => {
  it('uses a meaningful, dated name', () => {
    expect(backupFilename(new Date('2026-06-15T12:00:00Z'))).toBe('BriefReady_Backup_2026-06-15.json')
  })
})

describe('parseBackup', () => {
  const roundTrip = (backup) => parseBackup(JSON.stringify(backup))

  it('accepts a file it just exported', () => {
    const file = roundTrip(buildBackup([makeProject('prj_1', 'One')]))
    expect(file.ok).toBe(true)
    expect(file.projects).toHaveLength(1)
    expect(file.invalid).toBe(0)
    expect(file.total).toBe(1)
  })

  it('rejects malformed JSON', () => {
    const file = parseBackup('{not json at all')
    expect(file.ok).toBe(false)
    expect(file.code).toBe('malformed')
    expect(file.message).toMatch(/not valid JSON/i)
  })

  it('rejects an empty file', () => {
    expect(parseBackup('').code).toBe('empty')
    expect(parseBackup('   ').code).toBe('empty')
    expect(parseBackup(null).code).toBe('empty')
  })

  it('rejects a non-object root', () => {
    expect(parseBackup('["project"]').code).toBe('malformed')
    expect(parseBackup('"just a string"').code).toBe('malformed')
    expect(parseBackup('42').code).toBe('malformed')
  })

  it('rejects unsupported schema versions', () => {
    const v2 = { ...buildBackup([makeProject('prj_1', 'One')]), version: 2 }
    const file = parseBackup(JSON.stringify(v2))
    expect(file.ok).toBe(false)
    expect(file.code).toBe('version')
    expect(file.message).toMatch(/version 2/)

    const noVersion = { schema: BACKUP_SCHEMA, projects: [] }
    expect(parseBackup(JSON.stringify(noVersion)).code).toBe('version')
  })

  it('rejects files from a different tool (wrong schema marker)', () => {
    const foreign = { schema: 'other-backup-tool', version: STORAGE_VERSION, projects: [] }
    expect(parseBackup(JSON.stringify(foreign)).code).toBe('not_backup')
  })

  it('rejects a backup without a projects list', () => {
    const file = parseBackup(JSON.stringify({ schema: BACKUP_SCHEMA, version: STORAGE_VERSION }))
    expect(file.code).toBe('malformed')
  })

  it('counts unreadable entries but keeps the readable ones', () => {
    const backup = buildBackup([makeProject('prj_1', 'One'), { id: 'broken' }, 'junk'])
    const file = roundTrip(backup)
    expect(file.ok).toBe(true)
    expect(file.projects).toHaveLength(1)
    expect(file.invalid).toBe(2)
    expect(file.total).toBe(3)
  })

  it('rejects a backup where every entry is unreadable', () => {
    const file = roundTrip(buildBackup([{ id: 'broken' }]))
    expect(file.ok).toBe(false)
    expect(file.code).toBe('unreadable')
  })
})

describe('describeImportPlan', () => {
  it('summarises every outcome', () => {
    expect(
      describeImportPlan({ accepted: [{}, {}], duplicates: 1, renamed: 2, invalid: 3, overflow: 4 }),
    ).toBe('2 new · 1 duplicate id skipped · 2 renamed · 3 unreadable skipped · 4 over the 25-project limit skipped')
  })

  it('says when there is nothing to do', () => {
    expect(describeImportPlan({ accepted: [], duplicates: 0, renamed: 0, invalid: 0, overflow: 0 })).toBe(
      'nothing to import',
    )
  })
})
