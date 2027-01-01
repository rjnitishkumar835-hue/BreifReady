// Professional PDF export for a BriefReady project (Phase 4).
//
// Client-side generation with jsPDF, imported on demand so the library only
// loads when the user actually exports. Content rules mirror the application:
//   - evidence is quoted exactly as submitted,
//   - unavailable information reads exactly "To be confirmed",
//   - unclear items are labelled as NOT confirmed,
//   - nothing is invented.
//
// Text is sanitised through pdfSafe() before it reaches jsPDF. An embedded
// Unicode-compatible TrueType font (DejaVu Sans, lazy-loaded via pdfFonts.js)
// renders ₹, €, £, typographic punctuation and BMP Unicode cleanly without
// falling back to WinAnsi replacement. Non-BMP characters (e.g. emojis) are
// replaced with "?" because jsPDF's TTF encoder is BMP-only.

const MARGIN = { top: 22, bottom: 20, left: 18, right: 18 } // mm, A4

const INK = [30, 41, 59]
const BODY = [51, 65, 85]
const MUTED = [100, 116, 139]
const BRAND = [79, 70, 229]
const RULE = [226, 232, 240]
const HIGH = [185, 28, 28]
const MEDIUM = [180, 83, 9]

const PT_TO_MM = 0.3528

/**
 * Make text safe for jsPDF with the embedded Unicode font (DejaVu Sans):
 * control characters become spaces, BMP Unicode characters (₹, €, £, curly
 * quotes, dashes, accented letters) are preserved verbatim, and non-BMP
 * characters (e.g. 4-byte emojis) become "?".
 */
export function pdfSafe(text) {
  const source = String(text ?? '')
  let out = ''
  for (const ch of source) {
    const code = ch.codePointAt(0)
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      out += ' ' // control characters (incl. newlines/tabs) → space
      continue
    }
    if (code <= 0xffff) {
      out += ch // preserve BMP Unicode (incl. ₹, €, £, “”, —, …, accented Latin)
      continue
    }
    out += '?' // non-BMP (e.g. emoji) → safe placeholder
  }
  return out
}

function lineHeight(size) {
  return size * PT_TO_MM * 1.42
}

function ascent(size) {
  return size * PT_TO_MM * 0.8
}

/** Small writer that owns pagination, wrapping and keep-with-next rules. */
class Writer {
  constructor(doc, fontFamily = 'helvetica') {
    this.doc = doc
    this.fontFamily = fontFamily
    this.pageW = doc.internal.pageSize.getWidth()
    this.pageH = doc.internal.pageSize.getHeight()
    this.contentW = this.pageW - MARGIN.left - MARGIN.right
    this.y = MARGIN.top
  }

  get bottomLimit() {
    return this.pageH - MARGIN.bottom
  }

  newPage() {
    this.doc.addPage()
    this.y = MARGIN.top
  }

  /** Page-break only when the given height cannot fit. */
  ensure(height) {
    if (this.y + height > this.bottomLimit) this.newPage()
  }

  setFont(size, style, color) {
    this.doc.setFont(this.fontFamily, style)
    this.doc.setFontSize(size)
    this.doc.setTextColor(...color)
  }

  wrap(text, size, width) {
    this.setFont(size, 'normal', BODY)
    const lines = this.doc.splitTextToSize(pdfSafe(text), width)
    return Array.isArray(lines) ? lines : [String(lines)]
  }

  /** Write pre-wrapped lines starting at x; returns lines written. */
  drawLines(lines, x, size, style, color, lh = lineHeight(size)) {
    this.setFont(size, style, color)
    for (const line of lines) {
      this.ensure(lh)
      this.doc.text(line, x, this.y + ascent(size))
      this.y += lh
    }
    return lines.length
  }

  /**
   * Paragraph with an orphan guard: at least a couple of lines are kept
   * together with the preceding heading where page space allows.
   */
  paragraph(text, { size = 9.5, style = 'normal', color = BODY, x = MARGIN.left, width, gapBefore = 0, gapAfter = 2.6, keepLines = 2 } = {}) {
    const w = width ?? this.contentW
    const lh = lineHeight(size)
    this.y += gapBefore
    const lines = this.wrap(text, size, w)
    if (lines.length > 0) this.ensure(Math.min(lines.length, keepLines) * lh)
    this.drawLines(lines, x, size, style, color, lh)
    this.y += gapAfter
    return lines.length
  }

  /** Section heading (h2) that stays with its first lines. */
  heading(text, { size = 12.5, color = INK, gapBefore = 6, keepLines = 3 } = {}) {
    const lh = lineHeight(size)
    this.y += gapBefore
    this.ensure(Math.max(keepLines, 2) * lh)
    this.setFont(size, 'bold', color)
    this.doc.text(pdfSafe(text), MARGIN.left, this.y + ascent(size))
    this.y += lh + 1.4
  }

  /** Sub-heading (h3). */
  subheading(text, { size = 10.5, color = INK, gapBefore = 3.4 } = {}) {
    const lh = lineHeight(size)
    this.y += gapBefore
    this.ensure(2 * lh)
    this.setFont(size, 'bold', color)
    this.doc.text(pdfSafe(text), MARGIN.left, this.y + ascent(size))
    this.y += lh + 0.9
  }

  /** Bullet block: dot + wrapped text + indented sub-lines (evidence, reason). */
  bullet(text, subLines = []) {
    const size = 9.5
    const lh = lineHeight(size)
    const indent = 4.6
    const lines = this.wrap(text, size, this.contentW - indent)
    this.ensure(Math.min(lines.length, 2) * lh)
    this.setFont(size, 'normal', BODY)
    this.doc.circle(MARGIN.left + 1.1, this.y + ascent(size) - 1.1, 0.55, 'F')
    this.drawLines(lines, MARGIN.left + indent, size, 'normal', BODY, lh)

    for (const sub of subLines) {
      const subSize = sub.size ?? 8
      const subLh = lineHeight(subSize)
      const subIndent = indent + 3.2
      const subWrapped = this.wrap(sub.text, subSize, this.contentW - subIndent)
      this.ensure(Math.min(subWrapped.length, 1) * subLh)
      this.drawLines(subWrapped, MARGIN.left + subIndent, subSize, sub.style ?? 'italic', sub.color ?? MUTED, subLh)
    }
    this.y += 2.2
  }

  /** Horizontal rule. */
  rule(gapBefore = 3, gapAfter = 3) {
    this.y += gapBefore
    this.ensure(1)
    this.doc.setDrawColor(...RULE)
    this.doc.setLineWidth(0.3)
    this.doc.line(MARGIN.left, this.y, this.pageW - MARGIN.right, this.y)
    this.y += gapAfter
  }

  /** Page footers, drawn once the total page count is known. */
  drawFooters(projectName, generatedLabel) {
    const pages = this.doc.getNumberOfPages()
    const fy = this.pageH - MARGIN.bottom + 4.5
    const label = pdfSafe(projectName)
    const short = label.length > 64 ? `${label.slice(0, 61)}…` : label
    for (let page = 1; page <= pages; page += 1) {
      this.doc.setPage(page)
      this.doc.setDrawColor(...RULE)
      this.doc.setLineWidth(0.3)
      this.doc.line(MARGIN.left, fy - 3.4, this.pageW - MARGIN.right, fy - 3.4)
      this.setFont(7.5, 'normal', MUTED)
      this.doc.text(`BriefReady · ${short}`, MARGIN.left, fy)
      this.doc.text(`Page ${page} of ${pages}`, this.pageW - MARGIN.right, fy, { align: 'right' })
      this.setFont(7.5, 'italic', MUTED)
      this.doc.text(pdfSafe(generatedLabel), this.pageW / 2, fy, { align: 'center' })
    }
    return pages
  }
}

// ---------------------------------------------------------------------------
// Content helpers
// ---------------------------------------------------------------------------

function briefSection(brief, key) {
  return brief.sections.find((section) => section.key === key) ?? null
}

function renderBriefSection(writer, section) {
  if (!section) return
  if (section.status === 'to_be_confirmed') {
    writer.paragraph('To be confirmed', { style: 'italic', color: MUTED })
    return
  }
  for (const item of section.items) {
    const subs = []
    if (item.evidence) subs.push({ text: `Evidence: "${item.evidence}"` })
    writer.bullet(item.text, subs)
  }
}

/** Renders one or more brief sections under a single heading. */
function renderSectionGroup(writer, title, sections) {
  const usable = sections.filter(Boolean)
  if (usable.length === 0) return
  writer.heading(title)
  for (const section of usable) {
    if (usable.length > 1) writer.subheading(section.title)
    if (section.status === 'to_be_confirmed' || section.items.length === 0) {
      writer.paragraph('To be confirmed', { style: 'italic', color: MUTED, keepLines: 1 })
      continue
    }
    for (const item of section.items) {
      const subs = []
      if (item.evidence) subs.push({ text: `Evidence: "${item.evidence}"` })
      writer.bullet(item.text, subs)
    }
  }
}

function renderRequirementGroup(writer, title, intro, items, { showReason = false } = {}) {
  writer.heading(title)
  writer.paragraph(intro, { style: 'italic', color: MUTED, gapBefore: 0, size: 8.8 })
  if (items.length === 0) {
    writer.paragraph('None identified.', { color: MUTED, keepLines: 1 })
    return
  }
  for (const item of items) {
    const subs = []
    if (showReason && item.reason) subs.push({ text: `Why: ${item.reason}` })
    if (item.evidence) subs.push({ text: `Evidence: "${item.evidence}"` })
    writer.bullet(item.text, subs)
  }
}

function renderQuestions(writer, questions) {
  writer.heading('Client clarification questions (prioritised)')
  writer.paragraph(
    'Questions to send the client — these are NOT confirmed requirements. Answered questions should be re-checked against the brief before anything becomes a requirement.',
    { style: 'italic', color: MUTED, size: 8.8 },
  )
  if (questions.length === 0) {
    writer.paragraph('No clarification questions were generated for this project.', { color: MUTED })
    return
  }

  const priorityColor = { high: HIGH, medium: MEDIUM, low: MUTED }

  questions.forEach((question, index) => {
    const priority = String(question.priority ?? 'low').toUpperCase()
    const prefix = `${index + 1}. [${priority}] `
    const size = 9.5
    const lh = lineHeight(size)

    // Wrap the whole line once, then colour just the tag on the first line.
    const full = `${prefix}${question.question}`
    const lines = writer.wrap(full, size, writer.contentW)
    writer.ensure(Math.min(lines.length, 2) * lh)

    writer.setFont(size, 'bold', priorityColor[priority] ?? MUTED)
    writer.doc.text(prefix, MARGIN.left, writer.y + ascent(size))
    const prefixWidth = writer.doc.getTextWidth(prefix)
    writer.setFont(size, 'normal', BODY)
    const first = lines[0].slice(prefix.length)
    if (first) writer.doc.text(first, MARGIN.left + prefixWidth, writer.y + ascent(size))
    writer.y += lh

    for (const line of lines.slice(1)) {
      writer.ensure(lh)
      writer.setFont(size, 'normal', BODY)
      writer.doc.text(line, MARGIN.left, writer.y + ascent(size))
      writer.y += lh
    }

    writer.paragraph(`Why we ask: ${question.basis}`, {
      size: 8.8, style: 'italic', color: MUTED, x: MARGIN.left + 4.6,
      width: writer.contentW - 4.6, gapAfter: 1.4, keepLines: 1,
    })
    if (question.evidence) {
      writer.paragraph(`Evidence: "${question.evidence}"`, {
        size: 8, style: 'normal', color: MUTED, x: MARGIN.left + 4.6,
        width: writer.contentW - 4.6, gapAfter: 1.4, keepLines: 1,
      })
    }
    writer.paragraph(`Source: ${question.source} · Category: ${String(question.category ?? '').replace(/_/g, ' ')}`, {
      size: 8, style: 'normal', color: MUTED, x: MARGIN.left + 4.6,
      width: writer.contentW - 4.6, gapAfter: 3.4, keepLines: 1,
    })
  })
}

const STATUS_LABEL = { pending: 'Pending', reviewed: 'Reviewed', completed: 'Completed' }
const CLASSIFICATION_LABEL = { confirmed: 'Confirmed', unclear: 'Unclear', missing: 'Missing' }

function renderChecklist(writer, checklist) {
  writer.heading('Requirements checklist and statuses')
  writer.paragraph(
    'Statuses are review progress only — changing a status never changes the requirement text, the reason or the evidence.',
    { style: 'italic', color: MUTED, size: 8.8 },
  )
  if (checklist.length === 0) {
    writer.paragraph('No requirements were extracted from the request.', { color: MUTED })
    return
  }
  for (const classification of ['confirmed', 'unclear', 'missing']) {
    const group = checklist.filter((item) => item.classification === classification)
    if (group.length === 0) continue
    writer.subheading(`${CLASSIFICATION_LABEL[classification]} (${group.length})`)
    for (const item of group) {
      const subs = [
        { text: `Status: ${STATUS_LABEL[item.status] ?? item.status} · Category: ${String(item.category ?? '').replace(/_/g, ' ')}`, style: 'normal' },
      ]
      if (item.reason) subs.push({ text: `Reason: ${item.reason}` })
      if (item.evidence) subs.push({ text: `Evidence: "${item.evidence}"` })
      writer.bullet(item.text, subs)
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Filesystem-friendly, meaningful PDF filename. */
export function pdfFilename(projectName, date = new Date()) {
  const slug =
    String(projectName ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'project'
  const day = date.toISOString().slice(0, 10)
  return `BriefReady_${slug}_Brief_${day}.pdf`
}

/**
 * Generate the PDF for one project.
 *
 * @param {{ project: object, checklist?: object[] }} input — `project` is the
 *   stored record; `checklist` is the live checklist (with current statuses),
 *   falling back to the copy inside the workspace.
 * @returns {Promise<{ blob: Blob, pages: number, filename: string }>}
 */
export async function generateProjectPdf({ project, checklist }) {
  const [{ jsPDF }, { PDF_FONT_FAMILY, registerPdfFonts }] = await Promise.all([
    import('jspdf'),
    import('./pdfFonts.js'),
  ])
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: false })
  registerPdfFonts(doc)
  const writer = new Writer(doc, PDF_FONT_FAMILY)

  const workspace = project.workspace
  const brief = workspace.brief
  const liveChecklist = Array.isArray(checklist) && checklist.length > 0
    ? checklist
    : workspace.checklist
  const generated = new Date()
  const generatedLabel = `Generated ${generated.toLocaleString()}`

  // ---- Cover header ------------------------------------------------------
  writer.setFont(8.5, 'bold', BRAND)
  doc.text('BRIEFREADY · PROJECT BRIEF', MARGIN.left, writer.y)
  writer.y += 5.4

  const titleSize = 17
  const titleLines = writer.wrap(project.name || 'Untitled project', titleSize, writer.contentW)
  writer.ensure(titleLines.length * lineHeight(titleSize))
  writer.drawLines(titleLines, MARGIN.left, titleSize, 'bold', INK, lineHeight(titleSize))
  writer.y += 1.6
  writer.paragraph(`${generatedLabel} · Project ${project.id}`, {
    size: 8.5, color: MUTED, gapBefore: 0, gapAfter: 2.4, keepLines: 1,
  })
  writer.rule(0, 3)

  // ---- Original request (quoted box; splits across pages for long text) ---
  writer.heading('Original client request', { gapBefore: 0 })
  const requestLines = writer.wrap(project.originalRequest, 9.5, writer.contentW - 8)
  const requestLh = lineHeight(9.5)
  let consumed = 0
  while (consumed < requestLines.length) {
    writer.ensure(requestLh)
    const rectTop = writer.y
    const capacity = Math.max(1, Math.floor((writer.bottomLimit - rectTop - 7) / requestLh))
    const chunk = requestLines.slice(consumed, consumed + capacity)
    const boxHeight = chunk.length * requestLh + 7
    writer.doc.setFillColor(248, 250, 252)
    writer.doc.setDrawColor(...RULE)
    writer.doc.setLineWidth(0.3)
    writer.doc.rect(MARGIN.left, rectTop, writer.contentW, boxHeight, 'FD')
    writer.setFont(9.5, 'normal', BODY)
    chunk.forEach((line, index) => {
      writer.doc.text(line, MARGIN.left + 4, rectTop + 3.5 + ascent(9.5) + index * requestLh)
    })
    writer.y = rectTop + boxHeight + 1
    consumed += chunk.length
  }

  // ---- Brief sections ----------------------------------------------------
  renderSectionGroup(writer, 'Project overview', [briefSection(brief, 'overview')])
  renderSectionGroup(writer, 'Objectives and scope', [
    briefSection(brief, 'objectives'),
    briefSection(brief, 'scope'),
  ])

  const confirmed = liveChecklist.filter((item) => item.classification === 'confirmed')
  const unclear = liveChecklist.filter((item) => item.classification === 'unclear')
  const missing = liveChecklist.filter((item) => item.classification === 'missing')

  renderRequirementGroup(writer, 'Confirmed requirements',
    'Stated explicitly in the request and supported by exact evidence.', confirmed)
  renderRequirementGroup(writer, 'Unclear requirements (NOT confirmed)',
    'Ambiguous, subjective or unattributed — these are not agreed requirements and must be clarified first.',
    unclear, { showReason: true })
  renderRequirementGroup(writer, 'Missing information',
    'Not supplied in the request. In the brief these appear as “To be confirmed”.',
    missing, { showReason: true })

  renderSectionGroup(writer, 'Deliverables', [briefSection(brief, 'deliverables')])
  renderSectionGroup(writer, 'Design requirements', [briefSection(brief, 'design')])
  renderSectionGroup(writer, 'Technical requirements', [briefSection(brief, 'technical')])
  renderSectionGroup(writer, 'Budget', [briefSection(brief, 'budget')])
  renderSectionGroup(writer, 'Timeline', [briefSection(brief, 'timeline')])
  renderSectionGroup(writer, 'Client and developer responsibilities', [
    briefSection(brief, 'client_responsibilities'),
    briefSection(brief, 'developer_responsibilities'),
  ])
  renderSectionGroup(writer, 'Unresolved information', [briefSection(brief, 'unresolved')])

  // ---- Conflicts and Potential Dependencies (Phase 5) -------------------
  const conflicts = Array.isArray(workspace.analysis?.conflicts) ? workspace.analysis.conflicts : []
  writer.heading('Unresolved conflicts (requires client confirmation)')
  if (conflicts.length === 0) {
    writer.paragraph('No unresolved conflicts detected.', { color: MUTED, keepLines: 1 })
  } else {
    writer.paragraph(
      'Two or more statements conflict or create an inconsistency. Neither side has been selected automatically.',
      { style: 'italic', color: MUTED, size: 8.8 },
    )
    for (const conflict of conflicts) {
      writer.bullet(
        `[${String(conflict.priority ?? 'high').toUpperCase()}] ${conflict.explanation}`,
        [
          { text: `Statement A: "${conflict.statement_a}" (Evidence: "${conflict.evidence_a}")` },
          { text: `Statement B: "${conflict.statement_b}" (Evidence: "${conflict.evidence_b}")` },
          ...(conflict.resolution_question ? [{ text: `Question: ${conflict.resolution_question}`, style: 'normal' }] : []),
        ],
      )
    }
  }

  const dependencies = Array.isArray(workspace.analysis?.dependencies) ? workspace.analysis.dependencies : []
  writer.heading('Potential dependencies (NOT confirmed — to be confirmed)')
  if (dependencies.length === 0) {
    writer.paragraph('No potential dependencies flagged for this request.', { color: MUTED, keepLines: 1 })
  } else {
    writer.paragraph(
      'These are related decisions triggered by stated items. They are NOT approved requirements and must be confirmed with the client.',
      { style: 'italic', color: MUTED, size: 8.8 },
    )
    for (const dep of dependencies) {
      writer.bullet(dep.dependency, [
        { text: `Trigger: "${dep.trigger}" · ${dep.reason}` },
        ...(dep.evidence ? [{ text: `Evidence: "${dep.evidence}"` }] : []),
      ])
    }
  }

  // ---- Questions and checklist ------------------------------------------
  renderQuestions(writer, workspace.questions)
  renderChecklist(writer, liveChecklist)

  const pages = writer.drawFooters(project.name || 'Untitled project', generatedLabel)
  const filename = pdfFilename(project.name, generated)

  return { blob: doc.output('blob'), pages, filename }
}

/** Generate the PDF and trigger a browser download. */
export async function downloadProjectPdf({ project, checklist }) {
  const result = await generateProjectPdf({ project, checklist })
  const url = URL.createObjectURL(result.blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = result.filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return result
}
