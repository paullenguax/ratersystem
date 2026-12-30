// Centre audit scheduling rules, kept free of Firebase so they can be tested
// on their own (auditLogic.test.js). Dates are 'YYYY-MM-DD' strings
// throughout: an audit is due on a day, not at a moment.

const DEFAULTS = {
  // Off until an admin turns it on, so deploying never emails real centres
  remindersOn: false,
  // Days relative to the due date. The first one is also when the year's
  // audit opens and the centre is first invited to upload.
  reminderDays: [-30, -14, -3, 7, 14],
  // Days overdue before the team is told a personal reminder is needed
  escalateAfterDays: 21,
  // Days a received audit can wait for sign-off before the team is nudged.
  // The form promises the signed copy back within 5 days, so nudge before that
  signOffWithinDays: 3,
  // Who can give the Standard / Non-Standard result. Empty = any admin
  signOffEmails: ['paul@lenguax.com'],
  // Named on the Oversight Reports
  leadAuditor: 'Paul Read',
  alertEmails: [],
  replyTo: '',
  // SharePoint folder for copies (the browser does the copying)
  sharePointFolder: 'Centre Audits',
  // Also sent the welcome email when a new centre's initial audit is
  // signed off: the trainer, say
  welcomeCc: [],
}
const REPEAT_ALERT_DAYS = 7

const toMs = d => Date.parse(`${d}T00:00:00Z`)
const diffDays = (a, b) => Math.round((toMs(a) - toMs(b)) / 86400000)

function isDay(d) {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    !Number.isNaN(toMs(d)) && new Date(toMs(d)).toISOString().slice(0, 10) === d
}

// Same day next year; 29 February becomes 28 February
function addYear(d) {
  const next = `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`
  return isDay(next) ? next : `${next.slice(0, 8)}28`
}

function londonDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date)
}

function withDefaults(settings) {
  const s = { ...DEFAULTS, ...(settings ?? {}) }
  const days = (Array.isArray(s.reminderDays) ? s.reminderDays : []).filter(Number.isInteger)
  s.reminderDays = [...new Set(days.length ? days : DEFAULTS.reminderDays)].sort((a, b) => a - b)
  return s
}

const passedDays = (dueDate, settings, today) =>
  settings.reminderDays.filter(d => diffDays(today, dueDate) >= d)

// What the daily run should do for one centre.
// audit = the centre's open audit, or null.
function planCentre(centre, audit, settings, today) {
  const plan = { open: false, redate: false, email: null, passed: [], alert: null }
  if (centre.active === false || !isDay(centre.nextDue)) return plan

  const passed = passedDays(centre.nextDue, settings, today)
  if (!audit) {
    if (!passed.length) return plan
    plan.open = true
  } else if (audit.dueDate !== centre.nextDue) {
    // Due date was changed by hand: follow it, without re-sending reminders
    // for days that have already gone by on the new date
    plan.redate = true
  }
  plan.passed = passed

  const alertDue = !audit?.lastAlertDay || diffDays(today, audit.lastAlertDay) >= REPEAT_ALERT_DAYS

  if (audit?.status === 'received') {
    if (alertDue && audit.receivedDay && diffDays(today, audit.receivedDay) >= settings.signOffWithinDays) {
      plan.alert = 'sign_off'
    }
    return plan
  }

  if (!centre.auditorEmail) {
    if (alertDue) plan.alert = 'no_email'
    return plan
  }

  // A Non-Standard result: the audit itself is in, and what's outstanding is
  // evidence, so this counts from the result and not from the due date
  if (audit?.status === 'returned' && audit.result === 'non_standard') {
    const waited = diffDays(today, audit.returnedDay)
    if (waited >= settings.escalateAfterDays) {
      if (alertDue) plan.alert = 'chase_evidence'
    } else if (!centre.remindersPaused && diffDays(today, audit.lastEmailedDay ?? audit.returnedDay) >= REPEAT_ALERT_DAYS) {
      plan.email = 'evidence'
    }
    return plan
  }

  if (!centre.remindersPaused) {
    const sent = audit?.sentDays ?? []
    const isNew = passed.some(d => !sent.includes(d))
    // However many days were missed, only ever one email
    if (isNew && !plan.redate) plan.email = audit?.lastEmailedDay ? 'reminder' : 'request'
  }

  const overdue = diffDays(today, centre.nextDue)
  const sinceReturn = audit?.returnedDay ? diffDays(today, audit.returnedDay) : Infinity
  // An audit first requested when already long overdue gets its first email
  // a chance to work before anyone is asked to chase
  const hasBeenAsked = !!audit?.lastEmailedDay && diffDays(today, audit.lastEmailedDay) >= REPEAT_ALERT_DAYS
  if (alertDue && overdue >= settings.escalateAfterDays && sinceReturn >= REPEAT_ALERT_DAYS &&
      (hasBeenAsked || centre.remindersPaused)) {
    plan.alert = 'chase'
  }
  return plan
}

// Accepted uploads, by content as well as by extension
function fileType(name, buf) {
  const ext = (String(name).match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase()
  const hex = buf.subarray(0, 8).toString('hex')
  if (ext === 'pdf' && buf.subarray(0, 1024).includes('%PDF-')) return { ext, mime: 'application/pdf' }
  if ((ext === 'jpg' || ext === 'jpeg') && hex.startsWith('ffd8ff')) return { ext, mime: 'image/jpeg' }
  if (ext === 'png' && hex === '89504e470d0a1a0a') return { ext, mime: 'image/png' }
  if (ext === 'docx' && hex.startsWith('504b0304')) {
    return { ext, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  }
  if (ext === 'xlsx' && hex.startsWith('504b0304')) {
    return { ext, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  }
  if (ext === 'doc' && hex === 'd0cf11e0a1b11ae1') return { ext, mime: 'application/msword' }
  return null
}

module.exports = { DEFAULTS, diffDays, isDay, addYear, londonDay, withDefaults, passedDays, planCentre, fileType }
