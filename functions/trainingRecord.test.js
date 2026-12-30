// node --test
const test = require('node:test')
const assert = require('node:assert')
const { PDFDocument, StandardFonts } = require('pdf-lib')
const { counterSign, findBox } = require('./trainingRecord')
const { centreEmail } = require('./audits')

// A made-up two-page record, laid out like form 2020_1's last page
async function sampleRecord() {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  pdf.addPage([595, 842]).drawText('LOCAL AUDITOR TRAINING COURSE RECORD', { x: 50, y: 780, size: 14, font })
  const p = pdf.addPage([595, 842])
  p.drawText('Received & signed by Compliance Monitoring Manager:', { x: 57, y: 136, size: 10, font })
  p.drawText('COMPLIANCE MONITORING MANAGER', { x: 57, y: 69, size: 10, font })
  p.drawText('DATE', { x: 323, y: 69, size: 10, font })
  return Buffer.from(await pdf.save())
}

// 1×1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

test('finds the counter-signature box on the last page', async () => {
  const box = await findBox(await sampleRecord())
  assert.equal(box.pageIndex, 1)
  assert.equal(Math.round(box.x), 57)
  assert.equal(Math.round(box.dateX), 323)
})

test('signs a typed-up record in place, without adding a page', async () => {
  const out = await counterSign({ bytes: await sampleRecord(), mime: 'application/pdf' }, { name: 'Pat Example', day: '2026-03-12' }, { bytes: PNG, mime: 'image/png' })
  assert.equal(out.inPlace, true)
  assert.equal((await PDFDocument.load(out.pdf)).getPageCount(), 2)
})

test('a record with no text to find gets a counter-signature page', async () => {
  const blank = await PDFDocument.create()
  blank.addPage()
  const out = await counterSign({ bytes: Buffer.from(await blank.save()), mime: 'application/pdf' }, { name: 'Pat Example', day: '2026-03-12' }, null)
  assert.equal(out.inPlace, false)
  assert.equal((await PDFDocument.load(out.pdf)).getPageCount(), 2)
})

test('a photo of the record becomes a page, then the counter-signature page', async () => {
  const out = await counterSign({ bytes: PNG, mime: 'image/png' }, { name: 'Pat Example', day: '2026-03-12' }, null)
  assert.equal((await PDFDocument.load(out.pdf)).getPageCount(), 2)
})

test('welcome email: signer’s words, both copies attached, trainer copied in', () => {
  const centre = { name: 'Example Academy', auditorName: 'Sam Auditor', auditorEmail: 'sam@example.com', ccEmail: '' }
  const audit = { kind: 'initial', token: 'tok', dueDate: '2026-03-01' }
  const e = centreEmail('welcome', centre, audit, 'abc123def456', '2026-03-12', {
    signer: { name: 'Pat Example' }, nextDue: '2027-03-01', trainerName: 'Alex Trainer', replyTo: 'pat@example.com', cc: ['alex@example.com', 'SAM@example.com'],
    files: [{ name: 'record.pdf', pdf: Buffer.from('a') }, { name: 'audit.pdf', pdf: Buffer.from('b') }],
  })
  assert.match(e.text, /^Dear Sam Auditor,/)
  assert.match(e.text, /Hello from me, Pat Example, Compliance Monitoring Manager/)
  assert.match(e.text, /Example Academy is now a fully-compliant Satellite Centre/)
  assert.match(e.text, /in March of each year/)
  assert.match(e.text, /Regarding Alex’s training/)
  assert.match(e.text, /trainer-feedback\/abc123def456\/tok/)
  assert.deepEqual(e.cc, ['alex@example.com'])
  assert.equal(e.reply_to, 'pat@example.com')
  assert.deepEqual(e.attachments.map(a => a.filename), ['record.pdf', 'audit.pdf'])
})

test('initial audit request asks for the Training Course Record', () => {
  const centre = { name: 'Example Academy', auditorName: 'Sam', auditorEmail: 'sam@example.com', ccEmail: '' }
  const e = centreEmail('request', centre, { kind: 'initial', token: 't', dueDate: '2026-03-01' }, 'abc123def456', '2026-02-01')
  assert.match(e.subject, /^Initial audit for Example Academy/)
  assert.match(e.text, /Training Course Record/)
  const annual = centreEmail('request', centre, { token: 't', dueDate: '2026-03-01' }, 'abc123def456', '2026-02-01')
  assert.match(annual.subject, /^Annual audit/)
  assert.doesNotMatch(annual.text, /Training Course Record/)
})
