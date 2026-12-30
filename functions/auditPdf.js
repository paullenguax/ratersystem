// The Centre Audit Form as a PDF: as submitted, and again with Lenguax's
// result once reviewed. A centre that uploaded its own form gets just the
// result page. DejaVu is embedded because centres' names and comments
// aren't limited to Western European letters.
const fs = require('fs')
const { PDFDocument, rgb } = require('pdf-lib')
const fontkit = require('@pdf-lib/fontkit')
const F = require('./auditForm')

const BLUE = rgb(0, 0.322, 0.549), GREY = rgb(0.86, 0.86, 0.86), INK = rgb(0.1, 0.1, 0.1), WHITE = rgb(1, 1, 1), MUTED = rgb(0.4, 0.4, 0.4)
const W = 595.28, H = 841.89, M = 36, TW = W - 2 * M, BOTTOM = 50, SIZE = 9, LEAD = 12, PAD = 5
const COLS = [26, 218, 50, TW - 294]
const RESULT = { yes: 'Yes', no: 'No', na: 'N/A' }

let fontBytes
const fonts = () => (fontBytes ??= ['DejaVuSans', 'DejaVuSans-Bold'].map(n => fs.readFileSync(require.resolve(`dejavu-fonts-ttf/ttf/${n}.ttf`))))
const longDate = d => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))

function wrap(text, font, size, width) {
  const lines = []
  for (const para of String(text ?? '').replace(/\t/g, ' ').split(/\r?\n/)) {
    let line = ''
    for (let word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue }
      if (line) lines.push(line)
      // A single word wider than the column (a long link, say)
      while (font.widthOfTextAtSize(word, size) > width) {
        const chars = [...word]
        let n = chars.length
        while (n > 1 && font.widthOfTextAtSize(chars.slice(0, n).join(''), size) > width) n--
        lines.push(chars.slice(0, n).join(''))
        word = chars.slice(n).join('')
      }
      line = word
    }
    lines.push(line)
  }
  return lines
}

// d: { centreName, dueDate, submittedBy, submittedDay, form?, review?, initial?,
//      signature?: { bytes, mime } (the reviewer's handwritten signature) }
// review: { result, by, day, note?, action?, acceptedBy?, acceptedDay? }
async function auditPdf(d) {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const [regular, bold] = await Promise.all(fonts().map(b => pdf.embedFont(b, { subset: true })))
  pdf.setTitle(`Centre Audit: ${d.centreName}`)
  let page, y
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M }
  const room = h => { if (y - h < BOTTOM) { newPage(); return true } return false }
  const text = (lines, x, top, { font = regular, size = SIZE, color = INK } = {}) =>
    lines.forEach((l, i) => page.drawText(l, { x, y: top - size - i * LEAD, font, size, color }))
  const box = (x, top, w, h, fill) => page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: INK, borderWidth: 0.6, ...(fill && { color: fill }) })

  const heading = t => {
    room(24 + 50)
    box(M, y, TW, 24, GREY)
    text([t], M + PAD, y - 6, { font: bold, size: 11 })
    y -= 24
  }
  const columns = () => {
    let x = M
    ;['#', 'Requirement', 'Met?', 'Comments | Action required'].forEach((t, i) => {
      box(x, y, COLS[i], 20, BLUE)
      text([t], x + PAD, y - 5, { font: bold, color: WHITE })
      x += COLS[i]
    })
    y -= 20
  }
  const pair = (label, value) => {
    const lw = 190
    const lines = wrap(value, regular, SIZE, TW - lw - 2 * PAD)
    const labels = wrap(label, bold, SIZE, lw - 2 * PAD)
    const h = Math.max(lines.length, labels.length) * LEAD + 2 * PAD
    // Longer than a page can't happen with the length limits on what's typed
    room(h)
    box(M, y, lw, h, BLUE)
    box(M + lw, y, TW - lw, h)
    text(labels, M + PAD, y - PAD, { font: bold, color: WHITE })
    text(lines, M + lw + PAD, y - PAD)
    y -= h
  }
  const tick = (on, t) => {
    const lines = wrap(t, regular, SIZE, TW - 24)
    room(lines.length * LEAD + 6)
    page.drawRectangle({ x: M + 2, y: y - 10, width: 9, height: 9, borderColor: BLUE, borderWidth: 1 })
    if (on) {
      page.drawLine({ start: { x: M + 3.5, y: y - 5.5 }, end: { x: M + 6, y: y - 8.5 }, thickness: 1.6, color: BLUE })
      page.drawLine({ start: { x: M + 6, y: y - 8.5 }, end: { x: M + 11, y: y - 1 }, thickness: 1.6, color: BLUE })
    }
    text(lines, M + 20, y, on ? { font: regular } : { color: MUTED })
    y -= lines.length * LEAD + 6
  }

  newPage()
  text([d.form ? `${d.initial ? 'Initial ' : ''}Centre Audit Form` : `${d.initial ? 'Initial ' : ''}Centre Audit: Lenguax review`], M, y, { font: bold, size: 19, color: BLUE })
  text(['Lenguax | Test of English for Aeronautical Communication'], M, y - 26, { color: MUTED })
  y -= 50
  pair('Satellite Centre', d.centreName)
  pair('Local Auditor', d.submittedBy)
  const auditDate = d.form?.auditDate ?? d.auditDate
  if (auditDate) pair('Date of audit', longDate(auditDate))
  pair('Audit due', longDate(d.dueDate))
  y -= 14

  if (d.form) {
    for (const s of F.SECTIONS) {
      heading(s.title)
      columns()
      for (const item of s.items) {
        const a = d.form.answers[item.id]
        const cells = [[String(item.no)], wrap(item.label, regular, SIZE, COLS[1] - 2 * PAD), [RESULT[a.result]], wrap(a.comment, regular, SIZE, COLS[3] - 2 * PAD)]
        const h = Math.max(...cells.map(c => c.length)) * LEAD + 2 * PAD
        if (room(h)) columns()
        let x = M
        cells.forEach((c, i) => {
          box(x, y, COLS[i], h)
          text(c, x + PAD, y - PAD, i === 0 || (i === 2 && a.result !== 'yes') ? { font: bold } : {})
          x += COLS[i]
        })
        y -= h
      }
      y -= 14
    }
    room(130)
    heading('Local Auditor’s declaration')
    y -= 8
    for (const k of ['A', 'B']) tick(d.form.declaration === k, `${k}) ${F.DECLARATIONS[k]}`)
    pair('Signed electronically by', `${d.submittedBy}, ${longDate(d.submittedDay)}`)
    y -= 14
  } else {
    text(wrap('The centre sent its completed audit as a separate file. This page records Lenguax’s review of it.', regular, SIZE, TW), M, y)
    y -= 34
  }

  if (d.review) {
    const r = d.review
    room(150)
    heading('Compliance Monitoring Manager’s result')
    y -= 8
    tick(r.result === 'standard', 'Standard: no further action required')
    tick(r.result === 'non_standard', 'Non-Standard: further action is required, and evidence of implementation must be received before the next test day')
    if (r.action) pair('Action required', r.action)
    pair('Compliance Monitoring Manager', `Signed electronically by ${r.by}, ${longDate(r.day)}`)
    if (r.acceptedDay) pair('Evidence of action accepted', `Signed electronically by ${r.acceptedBy}, ${longDate(r.acceptedDay)}`)
    // The signature of whoever signed this copy: the last line above
    let sig = null
    try {
      if (d.signature) sig = d.signature.mime === 'image/png' ? await pdf.embedPng(d.signature.bytes) : await pdf.embedJpg(d.signature.bytes)
    } catch (err) { console.error('auditPdf: signature image unusable', err) }
    if (sig) {
      const lw = 190, h = 60
      room(h)
      box(M, y, lw, h, BLUE)
      box(M + lw, y, TW - lw, h)
      text(['Signature'], M + PAD, y - PAD, { font: bold, color: WHITE })
      const sh = h - 2 * PAD
      const sw = Math.min(sig.width * (sh / sig.height), TW - lw - 2 * PAD)
      page.drawImage(sig, { x: M + lw + PAD, y: y - PAD - sw * (sig.height / sig.width), width: sw, height: sw * (sig.height / sig.width) })
      y -= h
    }
  }

  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    p.drawText(d.form ? `Centre Audit Form ${F.VERSION}` : 'Centre Audit review', { x: M, y: 26, size: 8, font: regular, color: MUTED })
    const n = `Page ${i + 1} of ${pages.length}`
    p.drawText(n, { x: W - M - regular.widthOfTextAtSize(n, 8), y: 26, size: 8, font: regular, color: MUTED })
  })
  return Buffer.from(await pdf.save())
}

module.exports = { auditPdf, fonts, wrap }
