// Counter-signs a Local Auditor Training Course Record (form 2020_1): the
// Local Auditor and the Lenguax trainer have signed it, and the Compliance
// Monitoring Manager signs last, in the "Received & signed by Compliance
// Monitoring Manager" box on its last page.
//
// The box is found by its text, so a record typed up in Word and saved as a
// PDF is signed in place. A scan or photo has no text to find: it gets a
// counter-signature page added at the end instead.
const { PDFDocument, rgb } = require('pdf-lib')
const fontkit = require('@pdf-lib/fontkit')
const { fonts } = require('./auditPdf')

const INK = rgb(0.1, 0.1, 0.1), BLUE = rgb(0, 0.322, 0.549), MUTED = rgb(0.4, 0.4, 0.4)
const longDate = d => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const shortDate = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

// Where the box is: the "COMPLIANCE MONITORING MANAGER" label under the
// signature line, and the "DATE" label beside it. Last page first, as that's
// where the form has it. null if the PDF has no such text (a scan, say).
async function findBox(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // pdf.js takes over the buffer it's given, so it gets a copy
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 })
  let doc
  try {
    doc = await task.promise
  } catch {
    await task.destroy()
    return null
  }
  try {
    for (let n = doc.numPages; n >= 1; n--) {
      const page = await doc.getPage(n)
      if (page.rotate % 360 !== 0) continue
      const items = (await page.getTextContent()).items.filter(i => typeof i.str === 'string')
      const label = items.find(i => /^\s*COMPLIANCE MONITORING MANAGER\s*$/.test(i.str))
      if (!label) continue
      const [x, y] = label.transform.slice(4)
      const date = items.find(i => /^\s*DATE\s*$/i.test(i.str) && Math.abs(i.transform[5] - y) < 4 && i.transform[4] > x)
      return { pageIndex: n - 1, x, y, dateX: date ? date.transform[4] : null }
    }
    return null
  } finally {
    await task.destroy()
  }
}

async function embedSignature(pdf, signature) {
  if (!signature) return null
  try {
    return signature.mime === 'image/png' ? await pdf.embedPng(signature.bytes) : await pdf.embedJpg(signature.bytes)
  } catch (err) {
    console.error('counter-signature: signature image unusable', err)
    return null
  }
}

// record: { bytes, mime } as uploaded (PDF, JPG or PNG)
// signer: { name, day }   signature: { bytes, mime } | null
// Returns { pdf: Buffer, inPlace: boolean }
async function counterSign(record, signer, signature) {
  let pdf = null
  let box = null
  if (record.mime === 'application/pdf') {
    try {
      pdf = await PDFDocument.load(record.bytes, { ignoreEncryption: true, updateMetadata: false })
    } catch (err) {
      console.error('counter-signature: record could not be opened', err)
    }
    // Not finding the box only means a page is added instead
    if (pdf) box = await findBox(record.bytes).catch(err => { console.error('counter-signature: box not found', err); return null })
  }
  if (!pdf) {
    pdf = await PDFDocument.create()
    // A photo or scan of the record: on an A4 page of its own, then signed
    if (record.mime === 'image/jpeg' || record.mime === 'image/png') {
      const img = record.mime === 'image/png' ? await pdf.embedPng(record.bytes) : await pdf.embedJpg(record.bytes)
      const page = pdf.addPage([595.28, 841.89])
      const s = Math.min((595.28 - 60) / img.width, (841.89 - 60) / img.height)
      page.drawImage(img, { x: (595.28 - img.width * s) / 2, y: (841.89 - img.height * s) / 2, width: img.width * s, height: img.height * s })
    }
  }
  pdf.registerFontkit(fontkit)
  const [regular, bold] = await Promise.all(fonts().map(b => pdf.embedFont(b, { subset: true })))
  const sig = await embedSignature(pdf, signature)

  if (box) {
    const page = pdf.getPage(box.pageIndex)
    const top = box.y + 12
    if (sig) {
      // On the dotted line above the label, as a pen signature would be
      const h = 44
      const w = Math.min(sig.width * (h / sig.height), 190)
      page.drawImage(sig, { x: box.x + 4, y: top, width: w, height: w * (sig.height / sig.width) })
    } else {
      page.drawText(signer.name, { x: box.x + 4, y: top + 4, size: 12, font: regular, color: INK })
    }
    // Above the dotted line over "DATE", as the trainer's date is written
    page.drawText(shortDate(signer.day), { x: box.dateX ?? box.x + 266, y: box.y + 22, size: 11, font: bold, color: rgb(0.75, 0.1, 0.1) })
    return { pdf: Buffer.from(await pdf.save()), inPlace: true }
  }

  const page = pdf.addPage([595.28, 841.89])
  let y = 841.89 - 60
  page.drawText('Local Auditor Training Course Record', { x: 50, y, size: 18, font: bold, color: BLUE })
  y -= 28
  page.drawText('Received & signed by Compliance Monitoring Manager', { x: 50, y, size: 11, font: bold, color: INK })
  y -= 20
  if (sig) {
    const h = 50
    const w = Math.min(sig.width * (h / sig.height), 220)
    const sh = w * (sig.height / sig.width)
    page.drawImage(sig, { x: 50, y: y - sh, width: w, height: sh })
    y -= sh + 6
  }
  page.drawLine({ start: { x: 50, y }, end: { x: 290, y }, thickness: 0.6, color: INK })
  y -= 14
  page.drawText(`${signer.name}, Compliance Monitoring Manager`, { x: 50, y, size: 10, font: regular, color: INK })
  y -= 14
  page.drawText(`Signed electronically, ${longDate(signer.day)}`, { x: 50, y, size: 10, font: regular, color: MUTED })
  return { pdf: Buffer.from(await pdf.save()), inPlace: false }
}

module.exports = { counterSign, findBox }
