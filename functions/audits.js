// Annual centre audits: the register's reminders, the no-login upload page,
// and sign-off. Scheduling rules are in auditLogic.js.
//
// Every change to a centre_audits doc goes through here (firestore.rules
// refuses client writes), so the record of who submitted and who signed off
// can't be edited by hand.
const crypto = require('crypto')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { onSchedule } = require('firebase-functions/v2/scheduler')
const admin = require('firebase-admin')
const L = require('./auditLogic')

const APP = 'https://lenguax.com/ratersystem'
const FROM = 'Lenguax <notifications@lenguax.com>'
const FALLBACK_ALERT_EMAIL = 'paul@lenguax.com'
const MAX_FILES = 10
const MAX_BYTES = 15 * 1024 * 1024
const LINK_MINUTES = 15

const sleep = ms => new Promise(r => setTimeout(r, ms))
const longDate = d => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const uploadLink = (id, audit) => `${APP}/audit-upload/${id}/${audit.token}`

// ── emails ────────────────────────────────────────────────────────────────────

const SIGN_OFF = 'Kind regards,\nLenguax'

function centreEmail(kind, centre, audit, auditId, today, extra = {}) {
  const hello = `Dear ${centre.auditorName || 'Local Auditor'},`
  const due = longDate(audit.dueDate)
  const late = L.diffDays(today, audit.dueDate)
  const link = uploadLink(auditId, audit)
  const how = `You can upload it here, with no login needed:\n\n${link}\n\nThe link is for ${centre.name} only, so please share it only with colleagues who are helping with the audit.`
  let subject, body
  if (kind === 'request') {
    subject = `Annual audit for ${centre.name}: due ${due}`
    body = `The annual audit for ${centre.name} ${late > 0 ? `was due on ${due}` : `is due by ${due}`}. As the Local Auditor, please complete the audit form and send it to us.\n\n${how}`
  } else if (kind === 'reminder') {
    subject = `${late > 0 ? 'Overdue' : 'Reminder'}: annual audit for ${centre.name}`
    body = `We haven't yet received the annual audit for ${centre.name}, which ${late > 0 ? `was due on ${due}` : `is due by ${due}`}.\n\n${how}`
  } else if (kind === 'personal') {
    subject = `Annual audit for ${centre.name}`
    body = `${extra.message}\n\n${how}`
  } else if (kind === 'received') {
    subject = `Received: annual audit for ${centre.name}`
    body = `Thank you. We've received the annual audit for ${centre.name}. We'll review it and email you once it has been signed off.`
  } else if (kind === 'returned') {
    subject = `Changes needed: annual audit for ${centre.name}`
    body = `Thank you for sending the annual audit for ${centre.name}. Before we can sign it off, we need the following:\n\n${extra.message}\n\nPlease send us the complete, corrected audit. ${how}`
  } else {
    subject = `Signed off: annual audit for ${centre.name}`
    body = `The annual audit for ${centre.name} has been reviewed and signed off. There is nothing more you need to do.\n\nYour next audit is due by ${longDate(extra.nextDue)}. We'll be in touch before then.`
  }
  return {
    from: FROM,
    to: centre.auditorEmail,
    ...(centre.ccEmail && { cc: centre.ccEmail }),
    ...(extra.replyTo && { reply_to: extra.replyTo }),
    subject,
    text: `${hello}\n\n${body}\n\nIf you have any questions, just reply to this email.\n\n${SIGN_OFF}`,
  }
}

const ALERT_TEXT = {
  chase: 'Overdue, and the automatic reminders have not worked. Needs a personal reminder',
  no_email: 'Audit is due but there is no auditor email, so nothing can be sent',
  sign_off: 'Audit received and waiting to be signed off',
  email_failed: 'The email to the auditor could not be sent',
}

function alertDigest(alerts, settings) {
  const sections = Object.keys(ALERT_TEXT).map(k => {
    const rows = alerts.filter(a => a.kind === k)
    return rows.length ? `${ALERT_TEXT[k]}:\n${rows.map(r => `- ${r.centre} (due ${longDate(r.dueDate)})`).join('\n')}` : ''
  }).filter(Boolean)
  return {
    from: 'RaterSystem <notifications@lenguax.com>',
    to: alertTo(settings),
    subject: `Centre audits: ${alerts.length} need${alerts.length === 1 ? 's' : ''} attention`,
    text: `${sections.join('\n\n')}\n\nOpen Centre Audits: ${APP}/centre-audits`,
  }
}

const alertTo = s => s.alertEmails?.length ? s.alertEmails : [FALLBACK_ALERT_EMAIL]

module.exports = ({ sendResendEmail, assertAdmin, RESEND_API_KEY }) => {
  const db = () => admin.firestore()
  const now = () => admin.firestore.Timestamp.now()
  const bucket = () => admin.storage().bucket('ratersystem.firebasestorage.app')
  const centreRef = id => db().collection('audit_centres').doc(id)
  const auditRef = id => db().collection('centre_audits').doc(id)

  async function getSettings() {
    const s = L.withDefaults((await db().doc('config/audits').get()).data())
    // Emails invite a reply, and notifications@ isn't a mailbox anyone reads
    if (!s.replyTo) s.replyTo = FALLBACK_ALERT_EMAIL
    return s
  }

  async function caller(request) {
    const p = (await db().collection('people').doc(request.auth.uid).get()).data()
    return { uid: request.auth.uid, name: p?.name ?? 'Admin', email: p?.email ?? '' }
  }

  function str(v, max, label) {
    const s = String(v ?? '').trim()
    if (s.length > max) throw new HttpsError('invalid-argument', `${label} is too long`)
    return s
  }

  const newAudit = (centreId, centre) => ({
    centreId, centreName: centre.name, dueDate: centre.nextDue, status: 'requested',
    token: crypto.randomBytes(24).toString('base64url'),
    files: [], history: [], sentDays: [], emailLog: [], createdAt: now(),
  })

  // The centre's open audit, created if there isn't one. In a transaction so
  // the daily run and an admin's click can't both create it.
  async function openAudit(centreId) {
    const settings = await getSettings()
    return db().runTransaction(async tx => {
      const cSnap = await tx.get(centreRef(centreId))
      if (!cSnap.exists) throw new HttpsError('not-found', 'Centre not found')
      const centre = cSnap.data()
      if (centre.currentAuditId) {
        const aSnap = await tx.get(auditRef(centre.currentAuditId))
        if (aSnap.exists) {
          const audit = aSnap.data()
          // Follow a due date changed on the centre since this audit opened
          if (L.isDay(centre.nextDue) && audit.dueDate !== centre.nextDue) {
            const patch = { dueDate: centre.nextDue, sentDays: L.passedDays(centre.nextDue, settings, L.londonDay()) }
            tx.update(aSnap.ref, patch)
            Object.assign(audit, patch)
          }
          return { centre, auditId: aSnap.id, audit }
        }
      }
      if (!L.isDay(centre.nextDue)) throw new HttpsError('failed-precondition', 'Set the date this centre’s audit is due first')
      const ref = db().collection('centre_audits').doc()
      const audit = newAudit(centreId, centre)
      tx.set(ref, audit)
      tx.update(cSnap.ref, { currentAuditId: ref.id })
      return { centre, auditId: ref.id, audit }
    })
  }

  // Sends to the auditor and records it. Returns false if it didn't go.
  async function sendToCentre(kind, centre, audit, auditId, today, extra, patch = {}) {
    if (!centre.auditorEmail) return false
    const ok = await sendResendEmail(centreEmail(kind, centre, audit, auditId, today, extra))
    await auditRef(auditId).update(ok
      ? {
          ...patch, lastEmailError: null,
          emailLog: admin.firestore.FieldValue.arrayUnion({ kind, to: centre.auditorEmail, at: now(), ...(extra?.by && { by: extra.by }) }),
        }
      : { lastEmailError: `The last email (${today}) could not be sent` })
    return ok
  }

  // ── daily run ───────────────────────────────────────────────────────────────
  // dryRun reads only, and returns the emails it would have sent.
  async function runDaily({ dryRun }) {
    const settings = await getSettings()
    const today = L.londonDay()
    const emails = []
    const alerts = []
    const alerted = []
    const centres = await db().collection('audit_centres').get()

    for (const cDoc of centres.docs) {
      const centre = cDoc.data()
      try {
        const aSnap = centre.currentAuditId ? await auditRef(centre.currentAuditId).get() : null
        let audit = aSnap?.exists ? aSnap.data() : null
        let auditId = aSnap?.exists ? aSnap.id : null
        const plan = L.planCentre(centre, audit, settings, today)

        if (plan.open) {
          if (dryRun) { audit = newAudit(cDoc.id, centre); auditId = 'example' }
          else ({ audit, auditId } = await openAudit(cDoc.id))
        }
        if (plan.redate) {
          audit = { ...audit, dueDate: centre.nextDue }
          if (!dryRun) await auditRef(auditId).update({ dueDate: centre.nextDue, sentDays: plan.passed })
        }
        if (plan.email) {
          const extra = { replyTo: settings.replyTo }
          if (dryRun) {
            const { to, cc, subject, text } = centreEmail(plan.email, centre, audit, auditId, today, extra)
            emails.push({ to, cc: cc ?? '', subject, text: text.replaceAll(audit.token, '(private link)') })
          } else {
            const ok = await sendToCentre(plan.email, centre, audit, auditId, today, extra, { sentDays: plan.passed, lastEmailedDay: today })
            if (ok) emails.push({ to: centre.auditorEmail })
            else alerts.push({ kind: 'email_failed', centre: centre.name, dueDate: centre.nextDue })
            await sleep(600) // the email provider allows 2 a second
          }
        }
        if (plan.alert) {
          alerts.push({ kind: plan.alert, centre: centre.name, dueDate: centre.nextDue })
          alerted.push(auditId)
        }
      } catch (err) {
        // One bad record must not stop everyone else's reminders
        console.error(`centre audits: ${cDoc.id} failed`, err)
      }
    }

    if (alerts.length) {
      const digest = alertDigest(alerts, settings)
      if (dryRun) emails.push({ to: digest.to.join(', '), cc: '', subject: digest.subject, text: digest.text })
      else if (await sendResendEmail(digest)) {
        await Promise.all(alerted.map(id => auditRef(id).update({ lastAlertDay: today })))
      }
    }
    return { today, remindersOn: settings.remindersOn === true, emails }
  }

  // ── public upload page ──────────────────────────────────────────────────────

  function assertToken(snap, token) {
    const real = Buffer.from(String(snap.data()?.token ?? ''))
    const given = Buffer.from(String(token ?? ''))
    if (!snap.exists || !real.length || real.length !== given.length || !crypto.timingSafeEqual(real, given)) {
      throw new HttpsError('not-found', 'This upload link isn’t valid. Please use the link in our most recent email, or reply to it for help.')
    }
  }
  const idArg = v => {
    const id = String(v ?? '')
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw new HttpsError('not-found', 'This upload link isn’t valid.')
    return id
  }
  const assertOpen = audit => {
    if (!['requested', 'returned'].includes(audit.status)) {
      throw new HttpsError('failed-precondition', 'This audit has already been submitted.')
    }
  }
  async function signedUrl(path, name) {
    const [url] = await bucket().file(path).getSignedUrl({
      action: 'read', expires: Date.now() + LINK_MINUTES * 60 * 1000,
      responseDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    })
    return url
  }

  const publicOpts = { invoker: 'public', maxInstances: 10 }

  const auditUploadInfo = onCall(publicOpts, async request => {
    const snap = await auditRef(idArg(request.data?.auditId)).get()
    assertToken(snap, request.data?.token)
    const a = snap.data()
    const { form } = await getSettings()
    let formUrl = null
    if (form?.path) {
      try { formUrl = await signedUrl(form.path, form.name) } catch (err) { console.error('audit form link failed', err) }
    }
    return {
      centreName: a.centreName, dueDate: a.dueDate, status: a.status,
      returnNote: a.status === 'returned' ? a.returnNote ?? '' : '',
      files: a.files.map(f => ({ id: f.id, name: f.name, size: f.size })),
      formUrl, formName: form?.name ?? null,
    }
  })

  const auditUploadFile = onCall({ ...publicOpts, memory: '512MiB', concurrency: 4, timeoutSeconds: 120 }, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const snap = await ref.get()
    assertToken(snap, request.data?.token)
    assertOpen(snap.data())
    if (snap.data().files.length >= MAX_FILES) throw new HttpsError('resource-exhausted', `You can attach up to ${MAX_FILES} files`)

    const name = str(request.data?.name, 150, 'The file name').replace(/[\\/\p{Cc}]/gu, '_')
    const buf = Buffer.from(String(request.data?.data ?? ''), 'base64')
    if (!buf.length) throw new HttpsError('invalid-argument', 'That file is empty')
    if (buf.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'Each file can be up to 15 MB')
    const type = L.fileType(name, buf)
    if (!type) throw new HttpsError('invalid-argument', 'Please upload a PDF, Word, Excel, JPG or PNG file')

    const id = crypto.randomBytes(9).toString('hex')
    const path = `centre-audits/${ref.id}/${id}.${type.ext}`
    await bucket().file(path).save(buf, { resumable: false, contentType: type.mime })
    const file = { id, name, path, size: buf.length, uploadedAt: now() }
    try {
      await db().runTransaction(async tx => {
        const a = (await tx.get(ref)).data()
        assertOpen(a)
        if (a.files.length >= MAX_FILES) throw new HttpsError('resource-exhausted', `You can attach up to ${MAX_FILES} files`)
        tx.update(ref, { files: [...a.files, file] })
      })
    } catch (err) {
      await bucket().file(path).delete({ ignoreNotFound: true })
      throw err
    }
    return { id, name, size: buf.length }
  })

  const auditRemoveFile = onCall(publicOpts, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const path = await db().runTransaction(async tx => {
      const snap = await tx.get(ref)
      assertToken(snap, request.data?.token)
      const a = snap.data()
      assertOpen(a)
      const file = a.files.find(f => f.id === request.data?.fileId)
      if (file) tx.update(ref, { files: a.files.filter(f => f.id !== file.id) })
      return file?.path
    })
    if (path) await bucket().file(path).delete({ ignoreNotFound: true })
    return { ok: true }
  })

  const auditSubmit = onCall({ ...publicOpts, secrets: [RESEND_API_KEY] }, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const submittedBy = str(request.data?.submittedBy, 120, 'Your name')
    if (!submittedBy) throw new HttpsError('invalid-argument', 'Please enter your name')
    const today = L.londonDay()
    const audit = await db().runTransaction(async tx => {
      const snap = await tx.get(ref)
      assertToken(snap, request.data?.token)
      const a = snap.data()
      assertOpen(a)
      if (!a.files.length) throw new HttpsError('failed-precondition', 'Please attach the audit first')
      tx.update(ref, { status: 'received', submittedBy, submittedAt: now(), receivedDay: today, lastAlertDay: null })
      return a
    })
    // Recorded from here on: an email problem must not look like a failed upload
    let confirmed = false
    try {
      const settings = await getSettings()
      const centre = (await centreRef(audit.centreId).get()).data()
      confirmed = await sendToCentre('received', centre, audit, ref.id, today, { replyTo: settings.replyTo })
      await sendResendEmail({
        from: 'RaterSystem <notifications@lenguax.com>',
        to: alertTo(settings),
        subject: `Audit received: ${audit.centreName}`,
        text: `${submittedBy} has uploaded the annual audit for ${audit.centreName} (due ${longDate(audit.dueDate)}, ${audit.files.length} file${audit.files.length === 1 ? '' : 's'}).\n\nReview and sign it off here: ${APP}/centre-audits?centre=${audit.centreId}`,
      })
    } catch (err) {
      console.error('auditSubmit: emails failed', err)
    }
    return { confirmed }
  })

  // ── admin ───────────────────────────────────────────────────────────────────

  // Opens the year's audit early if need be, and emails the auditor now. With
  // a message it's a personal reminder: the admin's words, replies to them.
  const auditSendNow = onCall({ secrets: [RESEND_API_KEY] }, async request => {
    await assertAdmin(request)
    const me = await caller(request)
    const message = str(request.data?.message, 3000, 'The message')
    const { centre, audit, auditId } = await openAudit(str(request.data?.centreId, 60, 'Centre') || '-')
    if (!centre.auditorEmail) throw new HttpsError('failed-precondition', 'This centre has no auditor email')
    assertOpen(audit)
    const settings = await getSettings()
    const today = L.londonDay()
    const kind = message ? 'personal' : audit.lastEmailedDay ? 'reminder' : 'request'
    const ok = await sendToCentre(kind, centre, audit, auditId, today,
      { message, by: me.name, replyTo: message ? me.email || settings.replyTo : settings.replyTo },
      { lastEmailedDay: today, sentDays: L.passedDays(audit.dueDate, settings, today) })
    if (!ok) throw new HttpsError('unavailable', 'The email could not be sent. Please try again.')
    return { to: centre.auditorEmail }
  })

  // For a link to pass on by hand, or to upload an audit that came by email
  const auditUploadLink = onCall(async request => {
    await assertAdmin(request)
    const { audit, auditId } = await openAudit(str(request.data?.centreId, 60, 'Centre') || '-')
    return { url: uploadLink(auditId, audit) }
  })

  const auditFileUrl = onCall(async request => {
    await assertAdmin(request)
    const snap = await auditRef(idArg(request.data?.auditId)).get()
    const a = snap.data()
    const file = a && [...a.files, ...a.history.flatMap(h => h.files)].find(f => f.id === request.data?.fileId)
    if (!file) throw new HttpsError('not-found', 'File not found')
    return { url: await signedUrl(file.path, file.name) }
  })

  const auditReview = onCall({ secrets: [RESEND_API_KEY] }, async request => {
    await assertAdmin(request)
    const me = await caller(request)
    const ref = auditRef(idArg(request.data?.auditId))
    const signOff = request.data?.decision === 'sign_off'
    if (!signOff && request.data?.decision !== 'return') throw new HttpsError('invalid-argument', 'Unknown decision')
    const message = str(request.data?.message, 3000, 'The note')
    if (!signOff && !message) throw new HttpsError('invalid-argument', 'Say what the centre needs to change')
    const nextDue = request.data?.nextDue
    if (signOff && !L.isDay(nextDue)) throw new HttpsError('invalid-argument', 'Enter the next audit’s due date')
    const today = L.londonDay()

    const { audit, centre } = await db().runTransaction(async tx => {
      const a = (await tx.get(ref)).data()
      if (a?.status !== 'received') throw new HttpsError('failed-precondition', 'This audit isn’t waiting for sign-off. Refresh the page.')
      const c = (await tx.get(centreRef(a.centreId))).data()
      if (signOff) {
        if (nextDue <= a.dueDate) throw new HttpsError('invalid-argument', 'The next due date must be after this one')
        tx.update(ref, { status: 'signed_off', signedOffBy: me.name, signedOffByUid: me.uid, signedOffAt: now(), signOffNote: message })
        tx.update(centreRef(a.centreId), { currentAuditId: null, nextDue, lastSignedOffDay: today })
      } else {
        tx.update(ref, {
          status: 'returned', returnNote: message, returnedDay: today, returnedBy: me.name, files: [], lastAlertDay: null,
          history: [...a.history, { files: a.files, submittedBy: a.submittedBy, submittedAt: a.submittedAt, returnNote: message, returnedBy: me.name, returnedAt: now() }],
        })
      }
      return { audit: a, centre: c }
    })
    const settings = await getSettings()
    const emailed = await sendToCentre(signOff ? 'signed_off' : 'returned', centre, audit, ref.id, today,
      { message, nextDue, by: me.name, replyTo: settings.replyTo }, signOff ? {} : { lastEmailedDay: today })
    return { emailed }
  })

  // "What would go out today?" Sends nothing, whether or not reminders are on
  const auditPreviewRun = onCall({ timeoutSeconds: 120 }, async request => {
    await assertAdmin(request)
    return runDaily({ dryRun: true })
  })

  const auditDailyRun = onSchedule({
    schedule: '0 8 * * *', timeZone: 'Europe/London', secrets: [RESEND_API_KEY], timeoutSeconds: 540, maxInstances: 1,
  }, async () => {
    if ((await getSettings()).remindersOn !== true) return
    const { emails } = await runDaily({ dryRun: false })
    console.log(`centre audits: ${emails.length} reminder(s) sent`)
  })

  return {
    auditUploadInfo, auditUploadFile, auditRemoveFile, auditSubmit,
    auditSendNow, auditUploadLink, auditFileUrl, auditReview, auditPreviewRun, auditDailyRun,
  }
}
module.exports.centreEmail = centreEmail
module.exports.alertDigest = alertDigest
