// Run with: node --test   (from functions/)
const test = require('node:test')
const assert = require('node:assert')
const { addYear, isDay, withDefaults, planCentre, fileType, londonDay } = require('./auditLogic')

const Form = require('./auditForm')

const S = withDefaults({})
const centre = { nextDue: '2027-03-31', auditorEmail: 'a@example.com', active: true }
const asked = { status: 'requested', dueDate: '2027-03-31', sentDays: [-30], lastEmailedDay: '2027-03-01' }

test('dates', () => {
  assert.equal(addYear('2028-02-29'), '2029-02-28')
  assert.equal(addYear('2027-03-31'), '2028-03-31')
  assert.equal(isDay('2027-02-30'), false)
  assert.equal(londonDay(new Date('2027-07-01T23:30:00Z')), '2027-07-02')
})

test('nothing before the first reminder day, then opens and invites', () => {
  assert.equal(planCentre(centre, null, S, '2027-02-28').open, false)
  const p = planCentre(centre, null, S, '2027-03-01')
  assert.equal(p.open, true)
  assert.equal(p.email, 'request')
})

test('no repeat on the same day step; reminder on the next', () => {
  assert.equal(planCentre(centre, asked, S, '2027-03-10').email, null)
  assert.equal(planCentre(centre, asked, S, '2027-03-17').email, 'reminder')
})

test('missed days produce one email, not several', () => {
  const p = planCentre(centre, asked, S, '2027-04-20')
  assert.equal(p.email, 'reminder')
  assert.deepEqual(p.passed, [-30, -14, -3, 7, 14])
})

test('a full simulated year sends exactly the scheduled emails, then alerts weekly', () => {
  let audit = null; const emails = [], alerts = []
  for (let i = 0; i < 100; i++) {
    const today = new Date(Date.UTC(2027, 1, 20 + i)).toISOString().slice(0, 10)
    const p = planCentre(centre, audit, S, today)
    if (p.open) audit = { status: 'requested', dueDate: centre.nextDue, sentDays: [] }
    if (p.email) { emails.push([today, p.email]); audit.sentDays = p.passed; audit.lastEmailedDay = today }
    if (p.alert) { alerts.push([today, p.alert]); audit.lastAlertDay = today }
  }
  assert.deepEqual(emails, [['2027-03-01', 'request'], ['2027-03-17', 'reminder'], ['2027-03-28', 'reminder'], ['2027-04-07', 'reminder'], ['2027-04-14', 'reminder']])
  assert.deepEqual(alerts.slice(0, 2), [['2027-04-21', 'chase'], ['2027-04-28', 'chase']])
})

test('received audits are never chased, but are flagged for sign-off', () => {
  const a = { ...asked, status: 'received', receivedDay: '2027-04-01' }
  assert.deepEqual([planCentre(centre, a, S, '2027-04-03').email, planCentre(centre, a, S, '2027-04-03').alert], [null, null])
  assert.equal(planCentre(centre, a, S, '2027-04-06').alert, 'sign_off')
})

test('returned audits resume reminders and get a week before escalation', () => {
  const a = { ...asked, status: 'returned', returnedDay: '2027-04-25', sentDays: S.reminderDays, lastEmailedDay: '2027-04-25' }
  assert.equal(planCentre(centre, a, S, '2027-04-28').alert, null)
  assert.equal(planCentre(centre, a, S, '2027-05-02').alert, 'chase')
})

test('Non-Standard: weekly evidence reminders counted from the result, then an alert', () => {
  const a = { ...asked, status: 'returned', result: 'non_standard', returnedDay: '2027-03-05', lastEmailedDay: '2027-03-05' }
  assert.equal(planCentre(centre, a, S, '2027-03-11').email, null)
  assert.equal(planCentre(centre, a, S, '2027-03-12').email, 'evidence')
  const late = planCentre(centre, a, S, '2027-03-26')
  assert.deepEqual([late.email, late.alert], [null, 'chase_evidence'])
})

test('the form: complete, honest declaration, comments on exceptions', () => {
  const answers = Object.fromEntries(Form.ITEMS.map(i => [i.id, { result: 'yes', comment: '' }]))
  const f = { auditDate: '2027-03-01', declaration: 'A', answers }
  const problem = x => Form.formProblem(Form.cleanForm(x), '2027-03-02')
  assert.equal(Form.ITEMS.length, 37)
  assert.equal(problem(f), '')
  assert.match(problem({ ...f, auditDate: '2027-03-03' }), /future/)
  assert.match(problem({ ...f, answers: { ...answers, P1: {} } }), /1 question still needs/)
  assert.match(problem({ ...f, answers: { ...answers, P9: { result: 'no' } } }), /comment/)
  const no = { ...answers, P9: { result: 'no', comment: 'x' } }
  assert.match(problem({ ...f, answers: no }), /Choose B/)
  assert.equal(problem({ ...f, declaration: 'B', answers: no }), '')
  assert.deepEqual(Form.cleanForm({ answers: { evil: { result: 'yes' }, P1: { result: 'maybe' } } }).answers, {})
})

test('paused, inactive, no email, moved date', () => {
  assert.equal(planCentre({ ...centre, active: false }, null, S, '2027-03-31').open, false)
  assert.equal(planCentre({ ...centre, remindersPaused: true }, asked, S, '2027-04-10').email, null)
  assert.equal(planCentre({ ...centre, auditorEmail: '' }, null, S, '2027-03-31').alert, 'no_email')
  const moved = planCentre({ ...centre, nextDue: '2027-04-10' }, asked, S, '2027-03-28')
  assert.deepEqual([moved.redate, moved.email, moved.passed], [true, null, [-30, -14]])
})

test('file types need matching content', () => {
  assert.equal(fileType('a.pdf', Buffer.from('%PDF-1.7')).mime, 'application/pdf')
  assert.equal(fileType('a.pdf', Buffer.from('<html>')), null)
  assert.equal(fileType('a.exe', Buffer.from('MZ')), null)
  assert.equal(fileType('a.docm', Buffer.from('504b0304', 'hex')), null)
})
