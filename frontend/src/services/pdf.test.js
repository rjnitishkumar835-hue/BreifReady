// PDF export tests: valid file structure, required sections, multi-page
// support, "To be confirmed" handling, evidence preservation and text
// sanitisation (Phase 4).
import { describe, expect, it } from 'vitest'
import { generateProjectPdf, pdfFilename, pdfSafe } from './pdf'
import { makeProject, makeWorkspace } from '../test/fixtures'

/** Build a combined CID → Unicode map from all ToUnicode CMaps in the PDF. */
function parseToUnicodeMaps(raw) {
  const map = new Map()
  // Match bfchar entries: <0042> <0042>
  for (const m of raw.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const cid = parseInt(pair[1], 16)
      const hex = pair[2]
      const units = []
      for (let i = 0; i < hex.length; i += 4) {
        units.push(parseInt(hex.slice(i, i + 4), 16))
      }
      map.set(cid, String.fromCharCode(...units))
    }
  }
  // Match bfrange entries: <0003> <005A> <0020>
  for (const m of raw.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(r[1], 16)
      const end = parseInt(r[2], 16)
      let dst = parseInt(r[3], 16)
      for (let cid = start; cid <= end; cid += 1) {
        map.set(cid, String.fromCharCode(dst))
        dst += 1
      }
    }
  }
  return map
}

/** Extract text from both WinAnsi `(…) Tj` and embedded TTF Identity-H `<HEX> Tj` PDFs. */
function extractPdfText(buffer) {
  const raw = buffer.toString('latin1')
  const unicodeMap = parseToUnicodeMaps(raw)

  const lines = []
  // Embedded Unicode TTF (Identity-H): <XXXX...> Tj
  for (const m of raw.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)) {
    const hex = m[1]
    if (unicodeMap.size > 0 && hex.length % 4 === 0) {
      let decoded = ''
      for (let i = 0; i < hex.length; i += 4) {
        const cid = parseInt(hex.slice(i, i + 4), 16)
        decoded += unicodeMap.get(cid) ?? ''
      }
      if (decoded) lines.push(decoded)
    }
  }
  if (lines.length > 0) return lines.join('\n')

  // Fallback for standard WinAnsi `(…) Tj` operators
  const operators = raw.match(/\((?:[^()\\]|\\.)*\)\s*Tj/g) ?? []
  return operators
    .map((op) => op.slice(1, op.lastIndexOf(')')))
    .map((s) =>
      s
        .replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))
        .replace(/\\([nrtbf()\\])/g, (_, c) =>
          ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c]),
        ),
    )
    .join('\n')
}

async function generateText(project, checklist) {
  const result = await generateProjectPdf({ project, checklist })
  const buffer = Buffer.from(await result.blob.arrayBuffer())
  const text = extractPdfText(buffer)
  // Line-wrapping inserts newlines mid-sentence; flatten for assertions.
  return { ...result, buffer, text, flat: text.replace(/\s+/g, ' ') }
}

const LONG_REQUEST = `${'The client wants a complete e-commerce platform with product catalogue, cart, checkout and an admin dashboard for managing orders and stock. '.repeat(120)}`

describe('generateProjectPdf', () => {
  it('produces a structurally valid, downloadable PDF', async () => {
    const { blob, pages, filename, buffer } = await generateText(makeProject('prj_1', 'Bakery site'))
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(buffer.includes(Buffer.from('%%EOF'))).toBe(true)
    expect(pages).toBeGreaterThanOrEqual(1)
    expect(blob.size).toBeGreaterThan(1000)
    expect(filename).toMatch(/^BriefReady_bakery-site_Brief_\d{4}-\d{2}-\d{2}\.pdf$/)
  })

  it('contains every section the export contract requires', async () => {
    const { text } = await generateText(makeProject('prj_1', 'Bakery website brief'))

    const required = [
      'BRIEFREADY · PROJECT BRIEF',
      'Bakery website brief',
      'Generated',
      'Original client request',
      'Project overview',
      'Objectives and scope',
      'Project objectives',
      'Confirmed requirements',
      'Unclear requirements (NOT confirmed)',
      'Missing information',
      'Deliverables',
      'Design requirements',
      'Technical requirements',
      'Budget',
      'Timeline',
      'Client and developer responsibilities',
      'Client responsibilities',
      'Developer responsibilities',
      'Client clarification questions (prioritised)',
      'Requirements checklist and statuses',
      'Status: Pending',
      'Page 1 of',
      'BriefReady ·',
    ]
    for (const needle of required) {
      expect(text, `missing: ${needle}`).toContain(needle)
    }
  })

  it('renders the original request verbatim and preserves exact evidence', async () => {
    const project = makeProject('prj_1', 'Evidence check')
    const { flat } = await generateText(project)

    // Original request, quoted in full.
    expect(flat).toContain('We need a modern website for our bakery with a home page and contact form.')
    // Evidence quotes survive byte-for-byte (ASCII portion).
    expect(flat).toContain('Evidence: "budget around $2000"')
    expect(flat).toContain('Evidence: "ready by March"')
    expect(flat).toContain('Evidence: "We need a modern website"')
  })

  it('shows unavailable information as "To be confirmed" and invents nothing', async () => {
    const project = makeProject('prj_1', 'Gaps')
    const { flat } = await generateText(project)

    // Five fixture sections are to_be_confirmed → each renders the phrase.
    const occurrences = flat.split('To be confirmed').length - 1
    expect(occurrences).toBeGreaterThanOrEqual(5)

    // No fabricated values anywhere.
    expect(flat).not.toContain('TBD')
    expect(flat).not.toContain('$9999')
    expect(flat).not.toContain('Lorem ipsum')

    // Unclear requirements are explicitly framed as not confirmed.
    expect(flat).toContain('Unclear requirements (NOT confirmed)')
    expect(flat).toContain('these are not agreed requirements')
  })

  it('handles long content across multiple pages with numbered footers', async () => {
    const project = makeProject('prj_long', 'Long document', { originalRequest: LONG_REQUEST })
    const { pages, flat } = await generateText(project)

    expect(pages).toBeGreaterThan(1)
    expect(flat).toContain(`Page 1 of ${pages}`)
    expect(flat).toContain(`Page ${pages} of ${pages}`)
    // The request itself is present (box splits across pages rather than clipping).
    expect(flat).toContain('complete e-commerce platform')
  })

  it('renders prioritised questions with their priority tags and basis', async () => {
    const { flat } = await generateText(makeProject('prj_1', 'Questions'))
    expect(flat).toContain('[LOW]')
    expect(flat).toContain('[MEDIUM]')
    expect(flat).toContain('Could you share examples of websites you consider')
    expect(flat).toContain('Why we ask:')
    expect(flat).toContain('No content requirements were stated.')
  })

  it('carries live checklist statuses into the export', async () => {
    const project = makeProject('prj_1', 'Statuses')
    const checklist = project.workspace.checklist.map((item) =>
      item.id === 'req:1' ? { ...item, status: 'completed' } : item,
    )
    const { flat } = await generateText(project, checklist)
    expect(flat).toContain('Status: Completed')
    expect(flat).toContain('Confirmed (3)')
    expect(flat).toContain('Unclear (1)')
    expect(flat).toContain('Missing (1)')
  })

  it('falls back to the workspace checklist when none is passed', async () => {
    const project = makeProject('prj_1', 'Fallback')
    const { flat } = await generateText(project)
    expect(flat).toContain('Requirements checklist and statuses')
    expect(flat).toContain('No unresolved conflicts detected.')
    expect(flat).toContain('No potential dependencies flagged for this request.')
  })

  it('includes conflicts and potential dependencies labelled as unconfirmed when present', async () => {
    const project = makeProject('prj_p5', 'Phase 5 PDF')
    project.workspace.analysis.conflicts = [
      {
        id: 'conflict:deadline-urgency',
        category: 'deadline',
        statement_a: 'ASAP',
        statement_b: 'no urgency',
        evidence_a: 'We need it ASAP',
        evidence_b: 'there is no urgency',
        explanation: 'Urgent delivery conflicts with relaxed deadline.',
        resolution_question: 'Is this project urgent?',
        priority: 'high',
        classification: 'unresolved_conflict',
      },
    ]
    project.workspace.analysis.dependencies = [
      {
        id: 'dep:password-recovery',
        category: 'features_and_functionality',
        trigger: 'user login',
        dependency: 'Password recovery / reset flow',
        reason: 'User accounts typically require password reset.',
        evidence: 'Add user login',
        priority: 'high',
        classification: 'potential_dependency',
      },
    ]
    const { flat } = await generateText(project)
    expect(flat).toContain('Unresolved conflicts (requires client confirmation)')
    expect(flat).toContain('Urgent delivery conflicts with relaxed deadline.')
    expect(flat).toContain('Potential dependencies (NOT confirmed')
    expect(flat).toContain('Password recovery / reset flow')
  })

  it('preserves ₹, €, £, typographic punctuation and BMP Unicode inside the embedded PDF', async () => {
    const project = makeProject('prj_inr', 'INR “Unicode” — Check', {
      originalRequest: 'Budget is ₹50,000, optional €1,200 or £950 — “modern” style…',
    })
    const { flat, buffer } = await generateText(project)
    // Verify the embedded DejaVuSans font stream is present in the PDF
    expect(buffer.toString('latin1')).toContain('DejaVuSans')
    expect(flat).toContain('₹50,000')
    expect(flat).toContain('€1,200')
    expect(flat).toContain('£950')
    expect(flat).toContain('“modern”')
    expect(flat).toContain('—')
  })
})

describe('pdfFilename', () => {
  it('slugs the project name and stamps the date', () => {
    expect(pdfFilename('My Big Project!', new Date('2026-03-05T00:00:00Z'))).toBe(
      'BriefReady_my-big-project_Brief_2026-03-05.pdf',
    )
  })

  it('falls back when the name has nothing usable', () => {
    expect(pdfFilename('///', new Date('2026-03-05T00:00:00Z'))).toBe(
      'BriefReady_project_Brief_2026-03-05.pdf',
    )
  })
})

describe('pdfSafe', () => {
  it('preserves typographic characters and currency symbols for the embedded Unicode font', () => {
    expect(pdfSafe('“smart” ’quotes’ — dash … ₹50,000 €50 £20')).toBe('“smart” ’quotes’ — dash … ₹50,000 €50 £20')
  })

  it('replaces control characters with spaces', () => {
    expect(pdfSafe('line one\nline two\ttab')).toBe('line one line two tab')
  })

  it('keeps Latin-1 letters and BMP Unicode symbols', () => {
    expect(pdfSafe('café ñ €50 ₹50,000')).toBe('café ñ €50 ₹50,000')
  })

  it('replaces non-BMP characters (e.g. emojis) with "?" instead of corrupting the line', () => {
    expect(pdfSafe('hi 🚀 done')).toBe('hi ? done')
  })

  it('handles nullish input', () => {
    expect(pdfSafe(null)).toBe('')
    expect(pdfSafe(undefined)).toBe('')
  })
})
