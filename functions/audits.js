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
const Form = require('./auditForm')
const { auditPdf } = require('./auditPdf')
const { counterSign } = require('./trainingRecord')

const APP = 'https://lenguax.com/ratersystem'
const FROM = 'Lenguax <notifications@lenguax.com>'
const FALLBACK_ALERT_EMAIL = 'paul@lenguax.com'
const MAX_FILES = 10
const MAX_BYTES = 15 * 1024 * 1024
const LINK_MINUTES = 15

const sleep = ms => new Promise(r => setTimeout(r, ms))
const longDate = d => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const uploadLink = (id, audit) => `${APP}/audit-upload/${id}/${audit.token}`
const feedbackLink = (id, audit) => `${APP}/trainer-feedback/${id}/${audit.token}`
const monthYear = d => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const month = d => new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))

// A new centre's first audit comes with the Local Auditor Training Course
// Record, and its sign-off welcomes the centre
const isInitial = audit => audit?.kind === 'initial'

// ── emails ────────────────────────────────────────────────────────────────────

const SIGN_OFF = 'Kind regards,\nLenguax'

function centreEmail(kind, centre, audit, auditId, today, extra = {}) {
  const hello = `Dear ${centre.auditorName || 'Local Auditor'},`
  const due = longDate(audit.dueDate)
  const late = L.diffDays(today, audit.dueDate)
  const link = uploadLink(auditId, audit)
  const how = `You can fill it in online, or upload a completed form, with no login needed:\n\n${link}\n\nThe link is for ${centre.name} only, so please share it only with colleagues who are helping with the audit.`
  // "annual audit" in every email below, or "initial audit" for a new centre
  const what = isInitial(audit) ? 'initial audit' : 'annual audit'
  const record = isInitial(audit) ? ' Please send your Local Auditor Training Course Record with it, signed by you and your Lenguax trainer.' : ''
  let subject, body
  if (kind === 'welcome') return welcomeEmail(centre, audit, auditId, extra)
  if (kind === 'request') {
    subject = `${isInitial(audit) ? 'Initial' : 'Annual'} audit for ${centre.name}: due ${due}`
    body = `The ${what} for ${centre.name} ${late > 0 ? `was due on ${due}` : `is due by ${due}`}. As the Local Auditor, please complete the audit and send it to us within 5 days of carrying it out.${record}\n\n${how}`
  } else if (kind === 'reminder') {
    subject = `${late > 0 ? 'Overdue' : 'Reminder'}: ${what} for ${centre.name}`
    body = `We haven't yet received the ${what} for ${centre.name}, which ${late > 0 ? `was due on ${due}` : `is due by ${due}`}.\n\n${how}`
  } else if (kind === 'personal') {
    subject = `${isInitial(audit) ? 'Initial' : 'Annual'} audit for ${centre.name}`
    body = `${extra.message}\n\n${audit.result === 'non_standard' ? `You can upload it here, with no login needed:\n\n${link}` : how}`
  } else if (kind === 'received') {
    subject = `Received: ${what} for ${centre.name}`
    body = `Thank you. We've received ${extra.evidenceOnly ? 'your evidence for the' : 'the'} ${what} for ${centre.name}. We'll review it and email you the result within 5 days.`
  } else if (kind === 'non_standard' || kind === 'evidence') {
    const action = `${extra.message}\n\nPlease send evidence that this has been done before your next test day. You can upload it here, with no login needed:\n\n${link}`
    subject = kind === 'evidence' ? `Reminder: action needed after the audit of ${centre.name}` : `Action needed: ${what} for ${centre.name}`
    body = kind === 'evidence'
      ? `We haven't yet received evidence of the action agreed after the ${what} of ${centre.name}. What we need is:\n\n${action}`
      : !extra.pdf ? `Thank you for the evidence you sent for the ${what} for ${centre.name}. We still need the following before we can sign it off:\n\n${action}`
      : `Thank you for sending the ${what} for ${centre.name}. We've reviewed it, and the result is Non-Standard, which means further action is required:\n\n${action}${extra.pdf ? '\n\nThe signed copy is attached.' : ''}`
  } else if (kind === 'returned') {
    subject = `Changes needed: ${what} for ${centre.name}`
    body = `Thank you for sending the ${what} for ${centre.name}. Before we can sign it off, we need the following:\n\n${extra.message}\n\nPlease send us the complete, corrected audit. ${how}`
  } else {
    subject = `Signed off: ${what} for ${centre.name}`
    body = `The ${what} for ${centre.name} has been reviewed and signed off${extra.closed ? ', and the action we asked for is complete' : '. The result is Standard'}. There is nothing more you need to do, and the signed copy is attached.\n\nYour next audit is due by ${longDate(extra.nextDue)}. We'll be in touch before then.`
  }
  return {
    from: FROM,
    to: centre.auditorEmail,
    ...(centre.ccEmail && { cc: centre.ccEmail }),
    ...(extra.replyTo && { reply_to: extra.replyTo }),
    ...(extra.pdf && { attachments: [{ filename: extra.pdfName, content: extra.pdf.toString('base64') }] }),
    subject,
    text: `${hello}\n\n${body}\n\nIf you have any questions, just reply to this email.\n\n${SIGN_OFF}`,
  }
}

// Sent when a new centre's initial audit is signed off, in the Compliance
// Monitoring Manager's own words. extra: { signer: { name }, nextDue,
// closed, trainerName, replyTo, cc[], files: [{ name, pdf }] }
function welcomeEmail(centre, audit, auditId, extra) {
  const signer = extra.signer?.name || 'Paul Read'
  const hasRecord = extra.files?.length > 1
  const docs = hasRecord
    ? 'Please find attached counter-signed copies of\n\n1) the Local Auditor Training Course Record (to confirm successful completion of the course); and\n\n2) the initial Centre Audit Form that you completed.'
    : 'Please find attached the counter-signed copy of the initial Centre Audit Form that you completed.'
  const trainer = extra.trainerName ? `${extra.trainerName.split(' ')[0]}’s training` : 'your Local Auditor training'
  const text = [
    `Dear ${centre.auditorName || 'Local Auditor'},`,
    `Hello from me, ${signer}, Compliance Monitoring Manager at Lenguax.`,
    `We’re very happy to have ${centre.name} on board as a TEAC Centre partner, and we look forward to working with you.`,
    docs,
    `Based on the initial audit${extra.closed ? ', and the action you have since taken' : ''}, I’m happy to confirm that ${centre.name} is now a fully-compliant Satellite Centre of Lenguax.`,
    `As the official Local Auditor of the TEAC Centre there, please conduct this audit annually, in ${month(extra.nextDue)} of each year ideally. Your next one is due by ${longDate(extra.nextDue)}, and we’ll email you a reminder with a link to complete it online.`,
    '……………………',
    `Regarding ${trainer}, would you please let me know your sense of satisfaction for the following, where 1 = totally satisfied and 5 = totally dissatisfied, adding any further comments where you feel appropriate:\n\nA) The quality of the training\nB) The clarity of the training\nC) The manner of the Trainer\nD) The overall professionalism of the Trainer\n\nIt takes a minute here, with no login needed:\n\n${feedbackLink(auditId, audit)}`,
    'Many thanks in advance for your brief feedback.',
    `Best wishes,\n${signer.split(' ')[0]}\n\n${signer}\nCompliance Monitoring Manager, Lenguax`,
  ].join('\n\n')
  const cc = [...new Set([centre.ccEmail, ...(extra.cc ?? [])].filter(Boolean).map(e => e.toLowerCase()))]
    .filter(e => e !== centre.auditorEmail.toLowerCase())
  return {
    from: `${signer}, Lenguax <notifications@lenguax.com>`,
    to: centre.auditorEmail,
    ...(cc.length && { cc }),
    ...(extra.replyTo && { reply_to: extra.replyTo }),
    attachments: (extra.files ?? []).map(f => ({ filename: f.name, content: f.pdf.toString('base64') })),
    subject: `Welcome to Lenguax: ${centre.name} is now a TEAC Satellite Centre`,
    text,
  }
}

const ALERT_TEXT = {
  chase: 'Overdue, and the automatic reminders have not worked. Needs a personal reminder',
  chase_evidence: 'Non-Standard result, and no evidence of the action received yet. Needs a personal reminder',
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
    kind: centre.initialAudit === true ? 'initial' : 'annual',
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
          // And "initial audit" ticked or unticked, until anything is sent in
          const kind = centre.initialAudit === true ? 'initial' : 'annual'
          if (!audit.submittedAt && (audit.kind ?? 'annual') !== kind) {
            tx.update(aSnap.ref, { kind })
            audit.kind = kind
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
          const extra = { replyTo: settings.replyTo, message: audit.returnNote }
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
      // Non-Standard: the audit is in, only evidence of the action is wanted
      evidenceOnly: a.status === 'returned' && a.result === 'non_standard',
      files: a.files.map(f => ({ id: f.id, name: f.name, size: f.size })),
      form: { sections: Form.SECTIONS, declarations: Form.DECLARATIONS },
      draft: ['requested', 'returned'].includes(a.status) ? a.draft ?? null : null,
      formUrl, formName: form?.name ?? null,
      initial: isInitial(a),
      trainingRecord: a.trainingRecord ? { id: a.trainingRecord.id, name: a.trainingRecord.name, size: a.trainingRecord.size } : null,
      trainerName: a.trainerName ?? '',
    }
  })

  const auditUploadFile = onCall({ ...publicOpts, memory: '512MiB', concurrency: 4, timeoutSeconds: 120 }, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const snap = await ref.get()
    assertToken(snap, request.data?.token)
    assertOpen(snap.data())
    // The Training Course Record has a place of its own: it's counter-signed
    const training = request.data?.slot === 'training'
    if (training && (!isInitial(snap.data()) || snap.data().result === 'non_standard')) throw new HttpsError('failed-precondition', 'The Training Course Record isn’t needed for this audit')
    if (!training && snap.data().files.length >= MAX_FILES) throw new HttpsError('resource-exhausted', `You can attach up to ${MAX_FILES} files`)

    const name = str(request.data?.name, 150, 'The file name').replace(/[\\/\p{Cc}]/gu, '_')
    const buf = Buffer.from(String(request.data?.data ?? ''), 'base64')
    if (!buf.length) throw new HttpsError('invalid-argument', 'That file is empty')
    if (buf.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'Each file can be up to 15 MB')
    const type = L.fileType(name, buf)
    if (!type) throw new HttpsError('invalid-argument', 'Please upload a PDF, Word, Excel, JPG or PNG file')
    if (training && !['pdf', 'jpg', 'jpeg', 'png'].includes(type.ext)) throw new HttpsError('invalid-argument', 'Please upload the Training Course Record as a PDF, or a JPG or PNG photo')

    const id = crypto.randomBytes(9).toString('hex')
    const path = `centre-audits/${ref.id}/${id}.${type.ext}`
    await bucket().file(path).save(buf, { resumable: false, contentType: type.mime })
    const file = { id, name, path, size: buf.length, uploadedAt: now() }
    let replaced = null
    try {
      await db().runTransaction(async tx => {
        const a = (await tx.get(ref)).data()
        assertOpen(a)
        if (training) {
          replaced = a.trainingRecord ?? null
          tx.update(ref, { trainingRecord: file })
          return
        }
        if (a.files.length >= MAX_FILES) throw new HttpsError('resource-exhausted', `You can attach up to ${MAX_FILES} files`)
        tx.update(ref, { files: [...a.files, file] })
      })
    } catch (err) {
      await bucket().file(path).delete({ ignoreNotFound: true })
      throw err
    }
    if (replaced) await bucket().file(replaced.path).delete({ ignoreNotFound: true })
    return { id, name, size: buf.length }
  })

  const auditRemoveFile = onCall(publicOpts, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const path = await db().runTransaction(async tx => {
      const snap = await tx.get(ref)
      assertToken(snap, request.data?.token)
      const a = snap.data()
      assertOpen(a)
      if (a.trainingRecord && a.trainingRecord.id === request.data?.fileId) {
        tx.update(ref, { trainingRecord: null })
        return a.trainingRecord.path
      }
      const file = a.files.find(f => f.id === request.data?.fileId)
      if (file) tx.update(ref, { files: a.files.filter(f => f.id !== file.id) })
      // A file sent with an earlier, returned submission is still on record
      return a.history.some(h => h.files.some(f => f.id === file?.id)) ? null : file?.path
    })
    if (path) await bucket().file(path).delete({ ignoreNotFound: true })
    return { ok: true }
  })

  // Saved as the auditor goes, so they can finish later or on another device
  const auditSaveDraft = onCall(publicOpts, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const draft = Form.cleanForm(request.data?.form)
    await db().runTransaction(async tx => {
      const snap = await tx.get(ref)
      assertToken(snap, request.data?.token)
      assertOpen(snap.data())
      tx.update(ref, { draft })
    })
    return { ok: true }
  })

  async function savePdf(auditId, name, data, made) {
    const pdf = made ?? await auditPdf(data)
    const id = crypto.randomBytes(9).toString('hex')
    const path = `centre-audits/${auditId}/${id}.pdf`
    await bucket().file(path).save(pdf, { resumable: false, contentType: 'application/pdf' })
    return { pdf, file: { id, name, path, size: pdf.length, uploadedAt: now(), generated: true } }
  }
  const fileSafe = v => v.replace(/[^\p{L}\p{N} ._-]/gu, '').trim()

  // Each signer's handwritten signature, put on what they sign. Kept in
  // Storage, not the repository, which is public.
  const signatureFile = uid => bucket().file(`audit-signatures/${uid}`)
  async function signatureOf(uid) {
    try {
      const f = signatureFile(uid)
      const [[bytes], [meta]] = await Promise.all([f.download(), f.getMetadata()])
      return { bytes, mime: meta.contentType }
    } catch (err) {
      if (err?.code !== 404) console.error('signature could not be read', err)
      return null
    }
  }

  const auditSubmit = onCall({ ...publicOpts, memory: '512MiB', secrets: [RESEND_API_KEY] }, async request => {
    const ref = auditRef(idArg(request.data?.auditId))
    const submittedBy = str(request.data?.submittedBy, 120, 'Your name')
    if (!submittedBy) throw new HttpsError('invalid-argument', 'Please enter your name')
    const today = L.londonDay()
    const first = await ref.get()
    assertToken(first, request.data?.token)
    const current = first.data()
    assertOpen(current)
    const evidenceOnly = current.result === 'non_standard'
    let form = null
    if (!evidenceOnly && request.data?.mode === 'form') {
      form = Form.cleanForm(request.data?.form)
      const problem = Form.formProblem(form, today)
      if (problem) throw new HttpsError('failed-precondition', problem)
      if (request.data?.signed !== true) throw new HttpsError('failed-precondition', 'Please tick the box to sign the form')
    }
    // The online form needs no attachments: it becomes the PDF. The Health &
    // Safety policy is only wanted when it's new or has changed.
    if (!form && !current.files.length) throw new HttpsError('failed-precondition', evidenceOnly ? 'Please attach the evidence first' : 'Please attach the audit first')
    const needsRecord = isInitial(current) && !evidenceOnly
    const trainerName = needsRecord ? str(request.data?.trainerName, 120, 'Your trainer’s name') : ''
    if (needsRecord && !current.trainingRecord) throw new HttpsError('failed-precondition', 'Please attach your Local Auditor Training Course Record')
    if (needsRecord && !trainerName) throw new HttpsError('invalid-argument', 'Please enter your Lenguax trainer’s name')

    // Uploaded forms too: the Oversight Report goes by the year of the audit,
    // and a paper one can be sent in long after it was done
    const auditDate = form?.auditDate ?? request.data?.auditDate
    if (!evidenceOnly && !form) {
      if (!L.isDay(auditDate)) throw new HttpsError('invalid-argument', 'Enter the date of the audit')
      if (auditDate > today) throw new HttpsError('invalid-argument', 'The date of the audit can’t be in the future')
    }

    const made = form && await savePdf(ref.id, `${fileSafe(`Centre Audit Form - ${current.centreName} - ${form.auditDate}`)}.pdf`, {
      centreName: current.centreName, dueDate: current.dueDate, submittedBy, submittedDay: today, form,
    })
    const audit = await db().runTransaction(async tx => {
      const a = (await tx.get(ref)).data()
      assertOpen(a)
      if (!made && !a.files.length) throw new HttpsError('failed-precondition', 'Please attach the files again')
      if (needsRecord && !a.trainingRecord) throw new HttpsError('failed-precondition', 'Please attach your Local Auditor Training Course Record again')
      const files = made ? [made.file, ...a.files] : a.files
      tx.update(ref, {
        status: 'received', files, receivedDay: today, lastAlertDay: null, submittedAt: now(), submittedBy,
        // Evidence doesn't replace the auditor's signature or the form
        ...(!evidenceOnly && {
          form, auditDate, auditedBy: submittedBy, auditedDay: today,
          exceptions: form ? Form.exceptions(form) : null,
          ...(needsRecord && { trainerName }),
          ...(form && { draft: form }),
        }),
      })
      return { ...a, files }
    }).catch(async err => {
      if (made) await bucket().file(made.file.path).delete({ ignoreNotFound: true })
      throw err
    })
    // Recorded from here on: an email problem must not look like a failed upload
    let confirmed = false
    try {
      const settings = await getSettings()
      const centre = (await centreRef(audit.centreId).get()).data()
      confirmed = await sendToCentre('received', centre, audit, ref.id, today, { replyTo: settings.replyTo, evidenceOnly })
      await sendResendEmail({
        from: 'RaterSystem <notifications@lenguax.com>',
        to: alertTo(settings),
        subject: `${evidenceOnly ? 'Evidence' : isInitial(audit) ? 'Initial audit' : 'Audit'} received: ${audit.centreName}`,
        text: `${submittedBy} has sent ${evidenceOnly ? 'evidence of the action required by the' : 'the'} ${isInitial(audit) ? 'initial audit, with the Training Course Record,' : 'annual audit'} for ${audit.centreName} (due ${longDate(audit.dueDate)}, ${audit.files.length} file${audit.files.length === 1 ? '' : 's'}).\n\nReview and sign it off here: ${APP}/centre-audits?centre=${audit.centreId}`,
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
    const kind = message ? 'personal' : audit.status === 'returned' && audit.result === 'non_standard' ? 'evidence' : audit.lastEmailedDay ? 'reminder' : 'request'
    const ok = await sendToCentre(kind, centre, audit, auditId, today,
      { message: message || audit.returnNote, by: me.name, replyTo: message ? me.email || settings.replyTo : settings.replyTo },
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

  // A new token for the centre's open audit, so a previous auditor's link
  // stops working. Called when the auditor's email changes.
  const auditNewLink = onCall(async request => {
    await assertAdmin(request)
    const centreId = str(request.data?.centreId, 60, 'Centre')
    const centre = (await centreRef(centreId || '-').get()).data()
    if (!centre?.currentAuditId) return { ok: false }
    await auditRef(centre.currentAuditId).update({ token: crypto.randomBytes(24).toString('base64url') })
    return { ok: true }
  })

  // The browser copies files to SharePoint with the admin's own Microsoft
  // sign-in (as certificates do); this records where they went. An audit is
  // given by auditId; an Oversight Report by centreId and year, and the copy
  // is noted on the version last sent.
  const auditSharePointSaved = onCall(async request => {
    await assertAdmin(request)
    const me = await caller(request)
    const folderUrl = str(request.data?.folderUrl, 2000, 'The folder link')
    if (!/^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(folderUrl)) throw new HttpsError('invalid-argument', 'Not a SharePoint link')
    const count = Math.max(0, Math.min(100, Number(request.data?.count) || 0))
    const record = { folderUrl, count, by: me.name, at: now() }
    if (request.data?.auditId) {
      const ref = auditRef(idArg(request.data.auditId))
      if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Audit not found')
      await ref.update({ sharePoint: record })
      return { ok: true }
    }
    const centreId = str(request.data?.centreId, 60, 'Centre')
    const year = Number(request.data?.year)
    if (!/^[A-Za-z0-9]+$/.test(centreId) || !Number.isInteger(year)) throw new HttpsError('invalid-argument', 'Choose a report')
    const ref = db().collection('oversight_reports').doc(`${centreId}_${year}`)
    await db().runTransaction(async tx => {
      const r = (await tx.get(ref)).data()
      if (!r?.issues?.length) throw new HttpsError('failed-precondition', 'This report hasn’t been sent yet')
      tx.update(ref, { issues: [...r.issues.slice(0, -1), { ...r.issues.at(-1), sharePoint: record }] })
    })
    return { ok: true }
  })

  // Delete a centre added by mistake or for testing, with its audits and their
  // files. Refused once anything is on record (a signed-off audit, or an
  // Oversight Report): a real centre that stops is marked inactive instead.
  const auditDeleteCentre = onCall(async request => {
    await assertAdmin(request)
    const centreId = str(request.data?.centreId, 60, 'Centre')
    if (!/^[A-Za-z0-9]+$/.test(centreId)) throw new HttpsError('invalid-argument', 'Choose a centre')
    const audits = await db().collection('centre_audits').where('centreId', '==', centreId).get()
    const reports = await db().collection('oversight_reports').where('centreId', '==', centreId).limit(1).get()
    if (audits.docs.some(d => d.data().status === 'signed_off') || !reports.empty) {
      throw new HttpsError('failed-precondition', 'This centre has a signed-off audit or an Oversight Report on record, so it can’t be deleted. Mark it inactive instead.')
    }
    await db().runTransaction(async tx => {
      const c = await tx.get(centreRef(centreId))
      if (!c.exists) throw new HttpsError('not-found', 'Centre not found')
      audits.docs.forEach(d => tx.delete(d.ref))
      tx.delete(c.ref)
    })
    await Promise.all(audits.docs.map(d => bucket().deleteFiles({ prefix: `centre-audits/${d.id}/` }).catch(() => {})))
    return { ok: true, audits: audits.size }
  })

  // Admins, and anyone with people.canViewAudits (look only)
  async function assertAuditViewer(request) {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
    const p = (await db().collection('people').doc(request.auth.uid).get()).data()
    if (p?.role !== 'admin' && p?.canViewAudits !== true) throw new HttpsError('permission-denied', 'You don’t have access to centre audits')
  }

  const auditFileUrl = onCall(async request => {
    await assertAuditViewer(request)
    const snap = await auditRef(idArg(request.data?.auditId)).get()
    const a = snap.data()
    const file = a && [...a.files, a.signedCopy, a.trainingRecord, a.trainingRecordSigned, ...a.history.flatMap(h => [...h.files, h.signedCopy])].find(f => f && f.id === request.data?.fileId)
    if (!file) throw new HttpsError('not-found', 'File not found')
    return { url: await signedUrl(file.path, file.name) }
  })

  // sign_off     Standard, or evidence of a Non-Standard's action accepted
  // non_standard further action needed: signed copy goes out, link reopens
  // return       can't be reviewed as it is (incomplete, wrong file): no result
  const auditReview = onCall({ memory: '512MiB', secrets: [RESEND_API_KEY] }, async request => {
    await assertAdmin(request)
    const me = await caller(request)
    const settings = await getSettings()
    const ref = auditRef(idArg(request.data?.auditId))
    const decision = request.data?.decision
    if (!['sign_off', 'non_standard', 'return'].includes(decision)) throw new HttpsError('invalid-argument', 'Unknown decision')
    const signers = (settings.signOffEmails ?? []).map(e => e.toLowerCase())
    if (decision !== 'return' && signers.length && !signers.includes(String(request.auth.token?.email ?? me.email).toLowerCase())) {
      throw new HttpsError('permission-denied', `Only ${signers.join(' or ')} can give the audit result. This can be changed in Settings.`)
    }
    const message = str(request.data?.message, 2000, 'The note')
    if (decision !== 'sign_off' && !message) throw new HttpsError('invalid-argument', 'Say what the centre needs to do')
    const nextDue = request.data?.nextDue
    if (decision === 'sign_off' && !L.isDay(nextDue)) throw new HttpsError('invalid-argument', 'Enter the next audit’s due date')
    const today = L.londonDay()

    const before = (await ref.get()).data()
    const assertReceived = a => {
      if (a?.status !== 'received') throw new HttpsError('failed-precondition', 'This audit isn’t waiting for review. Refresh the page.')
      if (decision === 'sign_off' && nextDue <= a.dueDate) throw new HttpsError('invalid-argument', 'The next due date must be after this one')
    }
    assertReceived(before)
    // A new centre is welcomed once the Training Course Record is counter-signed
    const welcome = decision === 'sign_off' && isInitial(before)
    if (welcome && !before.trainingRecord) {
      throw new HttpsError('failed-precondition', 'The Local Auditor Training Course Record hasn’t been sent. Send the audit back and ask for it.')
    }
    // The first Non-Standard result stands; accepting the evidence is added to it
    const closing = decision === 'sign_off' && before.result === 'non_standard'
    const review = decision === 'return' ? null
      : closing ? { ...before.review, acceptedBy: me.name, acceptedDay: today }
      : { result: decision === 'sign_off' ? 'standard' : 'non_standard', by: me.name, day: today, ...(decision === 'non_standard' && { action: message }) }
    const signature = review ? await signatureOf(me.uid) : null
    // Made first: if the signed copies can't be produced, nothing is signed off
    const made = review && await savePdf(ref.id, `${fileSafe(`Centre Audit signed copy - ${before.centreName} - ${today}`)}.pdf`, {
      centreName: before.centreName, dueDate: before.dueDate, submittedBy: before.auditedBy, submittedDay: before.auditedDay,
      form: before.form ?? null, auditDate: before.auditDate, review, signature, initial: isInitial(before),
    })
    let record = null
    try {
      if (welcome) {
        const src = bucket().file(before.trainingRecord.path)
        const [[bytes], [meta]] = await Promise.all([src.download(), src.getMetadata()])
        const signed = await counterSign({ bytes, mime: meta.contentType }, { name: me.name, day: today }, signature)
        record = await savePdf(ref.id, `${fileSafe(`Local Auditor Training Course Record - ${before.auditedBy || before.centreName} - counter-signed`)}.pdf`, null, signed.pdf)
      }
    } catch (err) {
      await bucket().file(made.file.path).delete({ ignoreNotFound: true })
      console.error('auditReview: training record', err)
      throw new HttpsError('internal', 'The Training Course Record couldn’t be counter-signed, so nothing has been signed off. Please try again.')
    }

    const { audit, centre } = await db().runTransaction(async tx => {
      const a = (await tx.get(ref)).data()
      assertReceived(a)
      const c = (await tx.get(centreRef(a.centreId))).data()
      if (decision === 'sign_off') {
        tx.update(ref, {
          status: 'signed_off', result: review.result, review, signedCopy: made.file, signedOffBy: me.name, signedOffByUid: me.uid, signedOffAt: now(), signOffNote: message,
          ...(record && { trainingRecordSigned: record.file }),
          ...(a.signedCopy && { history: [...a.history, { files: [], signedCopy: a.signedCopy, submittedBy: a.auditedBy, submittedAt: a.submittedAt, returnNote: review.action, returnedBy: review.by, returnedAt: now() }] }),
        })
        tx.update(centreRef(a.centreId), { currentAuditId: null, nextDue, lastSignedOffDay: today, ...(welcome && { initialAudit: false }) })
      } else {
        tx.update(ref, {
          status: 'returned', returnNote: message, returnedDay: today, returnedBy: me.name, lastAlertDay: null,
          // An incomplete online form keeps its attachments, so only what's
          // wrong needs redoing
          files: decision === 'return' && a.form && a.result !== 'non_standard' ? a.files.filter(f => !f.generated) : [],
          ...(review && { result: 'non_standard', review, signedCopy: made.file }),
          history: [...a.history, {
            files: a.files, ...(a.signedCopy && { signedCopy: a.signedCopy }), submittedBy: a.submittedBy, submittedAt: a.submittedAt,
            returnNote: message, returnedBy: me.name, returnedAt: now(),
          }],
        })
      }
      return { audit: a, centre: c }
    }).catch(async err => {
      if (made) await bucket().file(made.file.path).delete({ ignoreNotFound: true })
      if (record) await bucket().file(record.file.path).delete({ ignoreNotFound: true })
      throw err
    })
    if (welcome) {
      const emailed = await sendToCentre('welcome', centre, audit, ref.id, today, {
        signer: me, nextDue, closed: closing, trainerName: audit.trainerName, by: me.name,
        replyTo: me.email || settings.replyTo, cc: settings.welcomeCc,
        files: [record, made].map(m => ({ name: m.file.name, pdf: m.pdf })),
      })
      return { emailed }
    }
    const kind = decision === 'sign_off' ? 'signed_off' : decision === 'non_standard' || audit.result === 'non_standard' ? 'non_standard' : 'returned'
    const emailed = await sendToCentre(kind, centre, audit, ref.id, today,
      { message, nextDue, closed: closing, by: me.name, replyTo: settings.replyTo, ...(made && { pdf: made.pdf, pdfName: made.file.name }) },
      decision === 'sign_off' ? {} : { lastEmailedDay: today })
    return { emailed }
  })

  // ── trainer feedback ────────────────────────────────────────────────────────
  // The welcome email asks the new Local Auditor to rate their training, on a
  // no-login page reached with the audit's link. Once only.
  const FEEDBACK_KEYS = ['A', 'B', 'C', 'D']
  async function feedbackAudit(request) {
    const snap = await auditRef(idArg(request.data?.auditId)).get()
    if (!snap.exists || !isInitial(snap.data()) || snap.data().status !== 'signed_off') {
      throw new HttpsError('not-found', 'This feedback link isn’t valid. Please reply to our email instead.')
    }
    assertToken(snap, request.data?.token)
    return snap
  }

  const auditFeedbackInfo = onCall(publicOpts, async request => {
    const a = (await feedbackAudit(request)).data()
    return { centreName: a.centreName, trainerName: a.trainerName ?? '', auditorName: a.auditedBy ?? '', done: !!a.feedback }
  })

  const auditFeedbackSubmit = onCall({ ...publicOpts, secrets: [RESEND_API_KEY] }, async request => {
    const snap = await feedbackAudit(request)
    const ratings = {}, comments = {}
    for (const k of FEEDBACK_KEYS) {
      const r = Number(request.data?.ratings?.[k])
      if (!Number.isInteger(r) || r < 1 || r > 5) throw new HttpsError('invalid-argument', `Please choose a number for ${k}`)
      ratings[k] = r
      comments[k] = str(request.data?.comments?.[k], 1500, `Your comment on ${k}`)
    }
    const by = str(request.data?.name, 120, 'Your name')
    const feedback = { ratings, comments, by, at: now() }
    await db().runTransaction(async tx => {
      const a = (await tx.get(snap.ref)).data()
      if (a.feedback) throw new HttpsError('already-exists', 'Thank you: your feedback has already been sent.')
      tx.update(snap.ref, { feedback })
    })
    const a = snap.data()
    const LABELS = { A: 'Quality of the training', B: 'Clarity of the training', C: 'Manner of the Trainer', D: 'Overall professionalism of the Trainer' }
    try {
      const settings = await getSettings()
      await sendResendEmail({
        from: 'RaterSystem <notifications@lenguax.com>',
        to: settings.signOffEmails?.length ? settings.signOffEmails : alertTo(settings),
        subject: `Training feedback: ${a.centreName}${a.trainerName ? ` (trainer ${a.trainerName})` : ''}`,
        text: `${by || a.auditedBy || 'The Local Auditor'} of ${a.centreName} has rated ${a.trainerName ? `${a.trainerName}’s` : 'their'} Local Auditor training (1 = totally satisfied, 5 = totally dissatisfied):\n\n${FEEDBACK_KEYS.map(k => `${k}) ${LABELS[k]}: ${ratings[k]}${comments[k] ? `\n   ${comments[k].replace(/\n/g, '\n   ')}` : ''}`).join('\n')}\n\nIt’s kept with the centre’s initial audit: ${APP}/centre-audits?centre=${a.centreId}`,
      })
    } catch (err) {
      console.error('auditFeedbackSubmit: email failed', err)
    }
    return { ok: true }
  })

  // ── signatures ──────────────────────────────────────────────────────────────
  // An admin's own signature image: get (a link to see it), set or remove
  const auditSignature = onCall(async request => {
    await assertAdmin(request)
    const f = signatureFile(request.auth.uid)
    const action = request.data?.action
    if (action === 'remove') {
      await f.delete({ ignoreNotFound: true })
      return { url: null }
    }
    if (action === 'set') {
      const buf = Buffer.from(String(request.data?.data ?? ''), 'base64')
      if (!buf.length || buf.length > 2 * 1024 * 1024) throw new HttpsError('invalid-argument', 'Choose a PNG or JPG image of up to 2 MB')
      const type = L.fileType(String(request.data?.name ?? ''), buf)
      if (!type || !type.mime.startsWith('image/')) throw new HttpsError('invalid-argument', 'Choose a PNG or JPG image')
      await f.save(buf, { resumable: false, contentType: type.mime })
    }
    const [exists] = await f.exists()
    if (!exists) return { url: null }
    const [url] = await f.getSignedUrl({ action: 'read', expires: Date.now() + LINK_MINUTES * 60 * 1000 })
    return { url }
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

  const oversight = require('./oversight')({
    db, now, bucket, assertAdmin, caller, getSettings, str, signedUrl, fileSafe, sendResendEmail, RESEND_API_KEY,
  })

  return {
    ...oversight,
    auditUploadInfo, auditUploadFile, auditRemoveFile, auditSaveDraft, auditSubmit,
    auditSendNow, auditUploadLink, auditNewLink, auditSharePointSaved, auditFileUrl, auditReview, auditPreviewRun, auditDailyRun,
    auditFeedbackInfo, auditFeedbackSubmit, auditSignature, auditDeleteCentre,
  }
}
module.exports.centreEmail = centreEmail
module.exports.alertDigest = alertDigest
