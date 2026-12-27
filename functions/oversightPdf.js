// Satellite Centre Annual Compliance Oversight Report (2022_1) as a PDF.
const fs = require('fs')
const path = require('path')
const { PDFDocument, rgb } = require('pdf-lib')
const fontkit = require('@pdf-lib/fontkit')
const { fonts, wrap } = require('./auditPdf')

const VERSION = '2022_1'
const BLUE = rgb(0, 0.322, 0.549), INK = rgb(0.1, 0.1, 0.1), WHITE = rgb(1, 1, 1), MUTED = rgb(0.4, 0.4, 0.4)
const W = 595.28, H = 841.89, M = 48, TW = W - 2 * M, BOTTOM = 52, PAD = 5, LW = 170

const LEVELS = { 1: 'Level 1 finding', 2: 'Level 2 finding', obs: 'Observation' }
const OVERVIEW = 'The purpose of this document is to officially report on Satellite Centre annual compliance with the prescribed procedures for TEAC administration and examining, based on findings within the Satellite Centre annual Audit Form (completed/submitted by the Centre’s Local Auditor), the Lenguax Senior Examiner’s assessment of the Centre’s examiners, and data from the Candidate Feedback survey.'
// *bold* as on the form
const DEFINITIONS = [
  '*A level 1 finding* shall be issued by Lenguax when any *significant* non-compliance with the procedures prescribed within either the TEAC Administration Manual or the TEAC Examiner Manual, or with the terms of an approval or certificate which lowers test reliability or integrity.',
  '*A level 2 finding* shall be issued by Lenguax when any non-compliance with the procedures prescribed within either the TEAC Administration Manual or the TEAC Examiner Manual, or with the terms of an approval or certificate which lowers test reliability or integrity.',
  '*An Observation* may be raised where there is potential for future non-compliance if no action is taken, or where an indication of an opportunity for quality improvement is needed. Corrective action is not obligatory for an observation, but acknowledgment and the identification of any intended action is expected. If you reject an observation, please justify your rationale.',
]
const formDate = d => d.split('-').reverse().join(' – ')

// d: { ref, centreName, leadAuditor, year, reportDay, administrators, raters, interlocutors, findings: [{ level, text }], draft }
async function oversightPdf(d) {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const [regular, bold] = await Promise.all(fonts().map(b => pdf.embedFont(b, { subset: true })))
  const asset = n => fs.readFileSync(path.join(__dirname, 'assets', n))
  const teac = await pdf.embedPng(asset('teac-logo.png'))
  const caa = await pdf.embedJpg(asset('uk-caa-logo.jpg'))
  pdf.setTitle(`Oversight Report ${d.ref}: ${d.centreName}`)
  let page, y
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M }
  const room = h => { if (y - h < BOTTOM) newPage() }
  const text = (lines, x, top, { font = regular, size = 9, lead = 12, color = INK } = {}) =>
    lines.forEach((l, i) => page.drawText(l, { x, y: top - size - i * lead, font, size, color }))
  const box = (x, top, w, h, fill) => page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: INK, borderWidth: 0.6, ...(fill && { color: fill }) })
  const heading = t => {
    room(50)
    box(M, y, TW, 20, BLUE)
    text([t], M + PAD, y - 5, { font: bold, color: WHITE })
    y -= 20
  }
  const pair = (label, value, font = regular) => {
    const lines = wrap(value || '—', font, 9, TW - LW - 2 * PAD)
    const h = lines.length * 12 + 2 * PAD - 1
    room(h)
    box(M, y, LW, h)
    box(M + LW, y, TW - LW, h)
    text([label], M + PAD, y - PAD, { font: bold })
    text(lines, M + LW + PAD, y - PAD, { font })
    y -= h
  }
  // Words with their own font, wrapped together
  const rich = (source, size, width) => {
    const words = source.split('*').flatMap((part, i) => part.split(' ').filter(Boolean).map(t => ({ t, font: i % 2 ? bold : regular })))
    const lines = [[]]
    let used = 0
    for (const w of words) {
      const len = w.font.widthOfTextAtSize(`${w.t} `, size)
      if (used + len > width && lines.at(-1).length) { lines.push([]); used = 0 }
      lines.at(-1).push({ ...w, x: used })
      used += len
    }
    return lines
  }

  newPage()
  page.drawImage(teac, { x: M, y: y - 48, width: 48 * teac.width / teac.height, height: 48 })
  page.drawImage(caa, { x: W - M - 58 * caa.width / caa.height, y: y - 58, width: 58 * caa.width / caa.height, height: 58 })
  y -= 74
  text(['OVERSIGHT REPORT'], M, y, { font: bold, size: 17, color: BLUE })
  const date = `Report Date: ${formDate(d.reportDay)}`
  text([date], W - M - bold.widthOfTextAtSize(date, 10), y - 5, { font: bold, size: 10 })
  y -= 28
  const overview = rich(`*OVERVIEW:* ${OVERVIEW}`, 8.5, TW)
  overview.forEach((l, i) => l.forEach(w => page.drawText(w.t, { x: M + w.x, y: y - 9 - i * 12, size: 8.5, font: w.font, color: INK })))
  y -= overview.length * 12 + 10

  heading('DETAILS')
  pair('Audit Reference Number', d.ref, bold)
  pair('Satellite Centre', d.centreName, bold)
  pair('Lead Auditor', d.leadAuditor, bold)
  pair('Audit Type', 'Annual Compliance')
  pair('Auditing Period Start Date', formDate(`${d.year}-01-01`))
  pair('Auditing Period End Date', formDate(`${d.year}-12-31`))
  heading('AUDITEES')
  pair('TEAC Administrator(s)', d.administrators)
  pair('TEAC Rater(s)', d.raters)
  pair('TEAC Interlocutor(s)', d.interlocutors)
  heading('FINDINGS | OBSERVATIONS')
  if (d.findings.length) d.findings.forEach((f, i) => pair(`${i + 1}. ${LEVELS[f.level]}`, f.text))
  else {
    box(M, y, TW, 40)
    text(['There were no findings and no observations.'], M + PAD, y - 8)
    y -= 40
  }

  const defs = DEFINITIONS.map(t => rich(t, 7.5, TW - 2 * PAD))
  const h = defs.reduce((n, l) => n + l.length * 10 + 6, 0) + 24
  room(h)
  box(M, y, TW, h)
  text(['DEFINITION OF FINDINGS | OBSERVATIONS'], M + PAD, y - 5, { font: bold, color: BLUE })
  let ty = y - 22
  for (const lines of defs) {
    lines.forEach((l, i) => l.forEach(w => page.drawText(w.t, { x: M + PAD + w.x, y: ty - 7.5 - i * 10, size: 7.5, font: w.font, color: INK })))
    ty -= lines.length * 10 + 6
  }

  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    p.drawText(`Annual Compliance Oversight Report ${VERSION}${d.draft ? '  |  PREVIEW, NOT ISSUED' : ''}`, { x: M, y: 28, size: 8, font: regular, color: MUTED })
    const n = `Page ${i + 1} of ${pages.length}`
    p.drawText(n, { x: W - M - regular.widthOfTextAtSize(n, 8), y: 28, size: 8, font: regular, color: MUTED })
  })
  return Buffer.from(await pdf.save())
}

module.exports = { oversightPdf, LEVELS }
