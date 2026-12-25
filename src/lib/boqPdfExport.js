/**
 * BOQ PDF — rendered from the same payload as the Excel export, so the PDF always shows
 * exactly what is on the BOQ screen (visible rows, ticked repair methodology, scaffolding
 * columns, RM summary, measurement sheet, line items).
 */

const MARGIN = 24
const BLUE = '#4472C4'
const DARK_BLUE = '#1E3A8A'
const GREY = '#E2E8F0'
const RED = '#B91C1C'

const str = (v) => (v === null || v === undefined ? '' : String(v))

function pageBottom(doc) {
  return doc.page.height - MARGIN
}

function usableWidth(doc) {
  return doc.page.width - MARGIN * 2
}

/** Scale column weights to the usable page width. */
function scaleCols(doc, weights) {
  const total = weights.reduce((a, b) => a + b, 0)
  const w = usableWidth(doc)
  return weights.map((x) => (x / total) * w)
}

function rowHeight(doc, cells, widths, fontSize, pad = 3) {
  doc.fontSize(fontSize)
  let h = 0
  cells.forEach((text, i) => {
    const t = str(text)
    const ch = t ? doc.heightOfString(t, { width: Math.max(widths[i] - pad * 2, 4) }) : 0
    if (ch > h) h = ch
  })
  return Math.max(h + pad * 2, fontSize + pad * 2)
}

function drawCells(doc, y, cells, widths, h, { fontSize = 7, bold = false, fill, color = '#111827', aligns = [] } = {}) {
  let x = MARGIN
  const pad = 3
  widths.forEach((w, i) => {
    if (fill) {
      doc.save().rect(x, y, w, h).fill(fill).restore()
    }
    doc.save().lineWidth(0.4).strokeColor('#CBD5E1').rect(x, y, w, h).stroke().restore()
    const t = str(cells[i])
    if (t) {
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(fontSize)
        .fillColor(color)
        .text(t, x + pad, y + pad, {
          width: Math.max(w - pad * 2, 4),
          align: aligns[i] || 'left',
          lineBreak: true,
        })
    }
    x += w
  })
  doc.fillColor('#111827').font('Helvetica')
}

export function renderBoqPdf(doc, payload = {}, extras = {}) {
  const bridge = payload.bridge || {}
  const insp = payload.inspection || {}

  // ---------- Title + bridge info ----------
  doc.rect(MARGIN, MARGIN, usableWidth(doc), 26).fill(BLUE)
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(14)
    .text('Bill of Quantities (BOQ)', MARGIN, MARGIN + 7, { width: usableWidth(doc), align: 'center' })
  doc.fillColor('#111827').font('Helvetica')
  doc.y = MARGIN + 34

  doc.fontSize(9).font('Helvetica-Oblique')
  const ident = payload.identity || bridge.bridge_identity_no || ''
  doc.text(
    `Bridge Identity No: ${ident}${bridge.highway_no && bridge.highway_no !== 'N/A' ? `  ·  Highway No: ${bridge.highway_no}` : ''}`,
    MARGIN,
    doc.y,
    { width: usableWidth(doc) },
  )
  doc.font('Helvetica')
  if (insp.id) {
    doc.text(
      `Last Approved Inspection: ${insp.id}    Inspection Date: ${str(insp.date) || 'N/A'}${
        extras.reportDate ? `    Report Date: ${extras.reportDate}` : ''
      }`,
      MARGIN,
      doc.y,
      { width: usableWidth(doc) },
    )
  }
  doc.moveDown(0.5)

  // Bridge general info table (label / value pairs, two blocks of 5)
  const info = [
    ['Project Name', bridge.project_name],
    ['Type of Structure', bridge.type_of_bridge],
    ['Chainage', bridge.chainage],
    ['No. of Spans', bridge.total_no_of_span],
    ['Slab Type', bridge.slab_type],
    ['Total Length', bridge.length_of_bridge],
    ['Deck Width', bridge.deck_width],
    ['Deck Height from GL', bridge.deck_height_from_gl],
    ['No. of Girders in Each Span', bridge.no_of_girders_each_span],
    ['Height of Bridge', bridge.height_of_bridge],
  ]
  {
    const widths = scaleCols(doc, [3, 2, 1.4, 1, 1.2, 1.2, 1.2, 1.4, 2.2, 1.4])
    const heads = info.map((i) => i[0])
    const vals = info.map((i) => i[1])
    const hh = rowHeight(doc, heads, widths, 7)
    let y = doc.y
    drawCells(doc, y, heads, widths, hh, { fontSize: 7, bold: true, fill: BLUE, color: '#FFFFFF' })
    y += hh
    const vh = rowHeight(doc, vals, widths, 7)
    drawCells(doc, y, vals, widths, vh, { fontSize: 7 })
    doc.y = y + vh + 10
  }

  // ---------- Main distress / BOQ measurement table ----------
  const W = scaleCols(doc, [11, 7, 14, 10, 4, 5, 5, 5, 5, 6, 22, 3, 3, 3, 4, 6])
  const HEAD = [
    'Element Name',
    'Notation',
    'Observation',
    'Location of Distress',
    'Fig. No.',
    'Units',
    'L (M)',
    'B (M)',
    'D (M)',
    'Area of Repair',
    'Repair Methodology',
    'No',
    'L',
    'W',
    'D',
    'Qty',
  ]
  const drawMainHead = () => {
    let y = doc.y
    const band = ['Distress Data', 'BOQ Measurement']
    const w1 = W.slice(0, 11).reduce((a, b) => a + b, 0)
    const w2 = W.slice(11).reduce((a, b) => a + b, 0)
    drawCells(doc, y, band, [w1, w2], 14, {
      fontSize: 8,
      bold: true,
      fill: BLUE,
      color: '#FFFFFF',
      aligns: ['center', 'center'],
    })
    y += 14
    const h = rowHeight(doc, HEAD, W, 6.5)
    drawCells(doc, y, HEAD, W, h, { fontSize: 6.5, bold: true, fill: DARK_BLUE, color: '#FFFFFF' })
    doc.y = y + h
  }
  const ensure = (h, redraw) => {
    if (doc.y + h > pageBottom(doc)) {
      doc.addPage()
      doc.y = MARGIN
      if (redraw) redraw()
    }
  }

  ensure(60, null)
  drawMainHead()

  const sections = Array.isArray(payload.sections) ? payload.sections : []
  for (const item of sections) {
    if (item.type === 'group') {
      ensure(18, drawMainHead)
      const fill = item.kind === 'pier' ? '#DBEAFE' : item.kind === 'nse' ? '#FEF3C7' : '#FEE2E2'
      const color = item.kind === 'pier' ? '#1E40AF' : item.kind === 'nse' ? '#92400E' : RED
      const y = doc.y
      drawCells(doc, y, [str(item.title).toUpperCase()], [usableWidth(doc)], 16, {
        fontSize: 8,
        bold: true,
        fill,
        color,
        aligns: ['center'],
      })
      doc.y = y + 16
    } else if (item.type === 'rmTotal') {
      // RM summary line: "<RM name> [unit] Total: x" | scaffolding qty label | scaffolding qty
      const label = `${str(item.rm)}    [${str(item.unit)}]    Total: ${str(item.total)}`
      const widths = [
        W.slice(0, 11).reduce((a, b) => a + b, 0),
        W[11] + W[12] + W[13] + W[14],
        W[15],
      ]
      const rowCells = [label, item.scaffoldQty ? 'Scaffolding Qty' : '', item.scaffoldQty || '']
      const h = rowHeight(doc, rowCells, widths, 7)
      ensure(h, drawMainHead)
      drawCells(doc, doc.y, rowCells, widths, h, { fontSize: 7, bold: true, fill: '#EEF2FF' })
      doc.y += h
    } else if (item.type === 'row') {
      const cells = [
        item.tableType,
        item.notation,
        item.observation,
        item.location,
        item.figNo || '',
        item.unit,
        item.length,
        item.width,
        item.depth,
        item.area,
        item.repairMethodology,
        item.no,
        item.l,
        item.w,
        item.d,
        item.qty,
      ]
      const h = rowHeight(doc, cells, W, 6.5)
      ensure(h, drawMainHead)
      drawCells(doc, doc.y, cells, W, h, { fontSize: 6.5 })
      doc.y += h
    }
  }

  if (!sections.some((s) => s.type === 'row')) {
    ensure(20, null)
    doc.fontSize(9).text('No distress rows with measured values for this inspection.', MARGIN, doc.y + 6)
    doc.moveDown()
  }

  // ---------- Measurement sheet ----------
  const measurements = Array.isArray(payload.measurementRows) ? payload.measurementRows : []
  if (measurements.length) {
    doc.addPage()
    doc.y = MARGIN
    doc.font('Helvetica-Bold').fontSize(12).fillColor(RED).text('Measurement Sheet', MARGIN, doc.y, {
      width: usableWidth(doc),
      align: 'center',
    })
    doc.fillColor('#111827').font('Helvetica')
    doc.moveDown(0.5)
    const MW = scaleCols(doc, [60, 8, 10, 12])
    const mHead = ['Description', 'Unit', 'Quantity (Span / +10% / Total)', 'Rounded Qty']
    const drawMHead = () => {
      const h = rowHeight(doc, mHead, MW, 8)
      drawCells(doc, doc.y, mHead, MW, h, { fontSize: 8, bold: true, fill: GREY })
      doc.y += h
    }
    drawMHead()
    for (const m of measurements) {
      const desc = `Item No. ${str(m.itemNo)} – ${str(m.title)}${m.sub ? `\n${m.sub}` : ''}`
      const qty = `Span: ${str(m.spanTotal)}\nAdding 10% extra: ${str(m.extra10)}\nTotal: ${str(m.totalWithExtra)}`
      const cells = [desc, m.unit, qty, m.roundedQty]
      const h = rowHeight(doc, cells, MW, 8)
      ensure(h, drawMHead)
      drawCells(doc, doc.y, cells, MW, h, { fontSize: 8 })
      doc.y += h
    }
  }

  // ---------- Line items ----------
  const lineItems = Array.isArray(payload.lineItems) ? payload.lineItems : []
  if (lineItems.length) {
    doc.addPage()
    doc.y = MARGIN
    doc.font('Helvetica-Bold').fontSize(12).fillColor(RED).text('Line Items', MARGIN, doc.y, {
      width: usableWidth(doc),
      align: 'center',
    })
    doc.fillColor('#111827').font('Helvetica')
    doc.moveDown(0.5)
    const LW = scaleCols(doc, [5, 55, 20, 7, 9, 7, 12])
    const lHead = ['S.No', 'Item Description', 'Short Description', 'Unit', 'Quantity', 'Rate', 'Remarks']
    const drawLHead = () => {
      const h = rowHeight(doc, lHead, LW, 8)
      drawCells(doc, doc.y, lHead, LW, h, { fontSize: 8, bold: true, fill: GREY })
      doc.y += h
    }
    drawLHead()
    for (const it of lineItems) {
      const cells = [
        it.item_no,
        `${str(it.title)}${it.sub ? `\n${it.sub}` : ''}`,
        it.short_name,
        it.unit,
        it.qty,
        it.rate || '',
        it.remarks || '',
      ]
      const h = rowHeight(doc, cells, LW, 8)
      ensure(h, drawLHead)
      drawCells(doc, doc.y, cells, LW, h, { fontSize: 8, aligns: ['center', 'left', 'left', 'center', 'right'] })
      doc.y += h
    }
  }

  // ---------- Report notes ----------
  const notes = [
    ['Remarks / Remedial Measures', extras.remarks],
    ['Conclusion', extras.conclusion],
    ['Causes of Distress', extras.causes],
  ].filter(([, v]) => str(v).trim() !== '')
  if (notes.length) {
    doc.addPage()
    doc.y = MARGIN
    for (const [title, text] of notes) {
      ensure(40, null)
      doc.font('Helvetica-Bold').fontSize(10).text(title, MARGIN, doc.y, { underline: true })
      doc.moveDown(0.25)
      doc.font('Helvetica').fontSize(9).text(str(text), MARGIN, doc.y, { width: usableWidth(doc) })
      doc.moveDown()
    }
  }

  // ---------- Structure layout images ----------
  for (const img of extras.images || []) {
    try {
      doc.addPage()
      doc.font('Helvetica-Bold').fontSize(10).text('Structure Layout', MARGIN, MARGIN)
      doc.image(img, MARGIN, MARGIN + 18, {
        fit: [usableWidth(doc), doc.page.height - MARGIN * 2 - 24],
        align: 'center',
      })
    } catch {
      // unsupported image format — skip
    }
  }
}
