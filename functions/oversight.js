// Annual Compliance Oversight Reports: one per centre per calendar year,
// filled in from the register and the year's audit, sent when an admin says.
const crypto = require('crypto')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const L = require('./auditLogic')
const Form = require('./auditForm')
const { oversightPdf, LEVELS } = require('./oversightPdf')

const LOCK_MS = 5 * 60 * 1000
const auditDay = a => a.auditDate || a.auditedDay || ''

// The year's audit, once it has a result
function auditFor(audits, year) {
  return audits.filter(a => a.result && auditDay(a).startsWith(`${year}-`))
    .sort((a, b) => auditDay(b).localeCompare(auditDay(a)))[0] ?? null
}

// What in the audit someone has to decide on before the report can say there
// were no findings
function flagsFor(audit) {
  if (!audit) return []
  const flags = audit.form
    ? Form.exceptions(audit.form).filter(x => x.result === 'no').map(x => `Requirement not met: ${x.id.startsWith('A') ? 'the Administrator ' : ''}${x.label.replace(/\.$/, '')}. ${x.comment}`)
    : ['The centre uploaded its own form, so its answers need reading.']
  if (audit.result === 'non_standard') flags.unshift(`The audit was Non-Standard. Action required: ${audit.review?.action ?? ''}`)
  return flags
}

// Saved decisions only count for the points that were there to be decided on
const isReviewed = (audit, report) => JSON.stringify(report?.reviewedFlags ?? []) === JSON.stringify(flagsFor(audit))

// Why a report can't go yet; '' when it can
function problemFor(centre, audit, report) {
  if (!audit) return 'No audit with a result for this year'
  if (!centre.auditorEmail) return 'No auditor email'
  if (!centre.code) return 'No centre code for the reference number'
  if (!centre.administrators || !centre.raters || !centre.interlocutors) return 'Administrator, rater or interlocutor names missing'
  if (!isReviewed(audit, report)) return 'The audit has points to decide on'
  return ''
}

// The form reads "2022/ -01": year / centre, then issue number
const refFor = (year, centre, issue) => `${year}/${centre.code || '?'}-${String(issue).padStart(2, '0')}`

module.exports = ({ db, now, bucket, assertAdmin, caller, getSettings, str, signedUrl, fileSafe, sendResendEmail, RESEND_API_KEY }) => {
  function args(request) {
    const year = Number(request.data?.year)
    if (!Number.isInteger(year) || year < 2020 || year > Number(L.londonDay().slice(0, 4))) throw new HttpsError('invalid-argument', 'Choose a year')
    const centreId = str(request.data?.centreId, 60, 'Centre')
    if (!/^[A-Za-z0-9]+$/.test(centreId)) throw new HttpsError('not-found', 'Centre not found')
    return { year, centreId, ref: db().collection('oversight_reports').doc(`${centreId}_${year}`) }
  }

  async function load(centreId, year, ref) {
    const [c, r, audits] = await Promise.all([
      db().collection('audit_centres').doc(centreId).get(), ref.get(),
      db().collection('centre_audits').where('centreId', '==', centreId).get(),
    ])
    if (!c.exists) throw new HttpsError('not-found', 'Centre not found')
    return { centre: c.data(), report: r.exists ? r.data() : null, audit: auditFor(audits.docs.map(d => d.data()), year) }
  }

  const pdfData = (centre, report, year, settings, issue, extra) => ({
    ref: refFor(year, centre, issue), centreName: centre.name, leadAuditor: settings.leadAuditor, year, reportDay: L.londonDay(),
    administrators: centre.administrators, raters: centre.raters, interlocutors: centre.interlocutors,
    findings: report?.findings ?? [], ...extra,
  })

  const oversightList = onCall(async request => {
    await assertAdmin(request)
    const { year } = args({ data: { ...request.data, centreId: 'x' } })
    const [centres, audits, reports] = await Promise.all(['audit_centres', 'centre_audits', 'oversight_reports'].map(c => db().collection(c).get()))
    const byId = new Map(reports.docs.map(d => [d.id, d.data()]))
    const all = audits.docs.map(d => d.data())
    return {
      rows: centres.docs.filter(d => d.data().active !== false).map(d => {
        const centre = d.data()
        const report = byId.get(`${d.id}_${year}`) ?? null
        const audit = auditFor(all.filter(a => a.centreId === d.id), year)
        const last = report?.issues?.at(-1)
        return {
          centreId: d.id, centreName: centre.name, auditorEmail: centre.auditorEmail ?? '',
          audit: audit && { day: auditDay(audit), result: audit.result },
          flags: flagsFor(audit), findings: report?.findings ?? [], reviewed: isReviewed(audit, report),
          problem: problemFor(centre, audit, report),
          issued: last ? { ref: last.ref, day: last.day, by: last.by, to: last.to, sharePointUrl: last.sharePoint?.folderUrl ?? null } : null,
          // Findings changed since it was sent
          changed: !!last && report.changedSinceIssue === true,
        }
      }).sort((a, b) => a.centreName.localeCompare(b.centreName)),
    }
  })

  const oversightSave = onCall(async request => {
    await assertAdmin(request)
    const { centreId, year, ref } = args(request)
    const findings = (Array.isArray(request.data?.findings) ? request.data.findings : []).slice(0, 20).map(f => ({
      level: String(f?.level ?? ''), text: str(f?.text, 1500, 'A finding').replace(/\s+/g, ' '),
    }))
    if (findings.some(f => !LEVELS[f.level] || !f.text)) throw new HttpsError('invalid-argument', 'Give every finding a level and a description')
    const me = await caller(request)
    const { audit } = await load(centreId, year, ref)
    await db().runTransaction(async tx => {
      const r = (await tx.get(ref)).data()
      const same = JSON.stringify(r?.findings ?? []) === JSON.stringify(findings)
      tx.set(ref, {
        ...(r ?? { centreId, year, issues: [] }), findings, reviewedFlags: flagsFor(audit), reviewedBy: me.name, reviewedAt: now(),
        changedSinceIssue: r?.changedSinceIssue === true || (!!r?.issues?.length && !same),
      })
    })
    return { ok: true }
  })

  const oversightPreview = onCall({ memory: '512MiB' }, async request => {
    await assertAdmin(request)
    const { centreId, year, ref } = args(request)
    const { centre, report } = await load(centreId, year, ref)
    const pdf = await oversightPdf(pdfData(centre, report, year, await getSettings(), (report?.issues?.length ?? 0) + 1, { draft: true }))
    return { pdf: pdf.toString('base64') }
  })

  // One centre per call; the page works through the ticked ones
  const oversightIssue = onCall({ memory: '512MiB', secrets: [RESEND_API_KEY], timeoutSeconds: 120 }, async request => {
    await assertAdmin(request)
    const me = await caller(request)
    const { centreId, year, ref } = args(request)
    // The report also rests on two sources that aren't in this system
    if (request.data?.confirmed !== true) throw new HttpsError('failed-precondition', 'Confirm the examiner assessments and candidate feedback have been checked')
    const { centre, audit } = await load(centreId, year, ref)

    // Claimed first, so two clicks can't send it twice
    const report = await db().runTransaction(async tx => {
      const r = (await tx.get(ref)).data() ?? { centreId, year, findings: [], issues: [] }
      const problem = problemFor(centre, audit, r)
      if (problem) throw new HttpsError('failed-precondition', problem)
      if (r.issues.length && !r.changedSinceIssue) throw new HttpsError('failed-precondition', 'This report has already been sent')
      if (r.sendingSince && Date.now() - r.sendingSince < LOCK_MS) throw new HttpsError('aborted', 'This report is already being sent')
      tx.set(ref, { ...r, sendingSince: Date.now() })
      return r
    })

    const settings = await getSettings()
    const issue = report.issues.length + 1
    const data = pdfData(centre, report, year, settings, issue)
    const id = crypto.randomBytes(9).toString('hex')
    const path = `centre-audits/oversight/${ref.id}/${id}.pdf`
    try {
      const pdf = await oversightPdf(data)
      const name = `${fileSafe(`Oversight Report ${year} - ${centre.name}`)}.pdf`
      await bucket().file(path).save(pdf, { resumable: false, contentType: 'application/pdf' })
      const n = data.findings.length
      const ok = await sendResendEmail({
        from: 'Lenguax <notifications@lenguax.com>', to: centre.auditorEmail,
        ...(centre.ccEmail && { cc: centre.ccEmail }), reply_to: settings.replyTo,
        subject: `${issue > 1 ? 'Updated ' : ''}Annual Compliance Oversight Report ${year}: ${centre.name}`,
        text: `Dear ${centre.auditorName || 'Local Auditor'},\n\nThank you for your work on this year's audit. ${issue > 1 ? 'An updated' : 'The'} Annual Compliance Oversight Report for ${centre.name}, covering ${year}, is attached${issue > 1 ? '. It replaces the one we sent before' : ''}.\n\n${n
          ? `It includes ${n} finding${n === 1 ? '' : 's'} or observation${n === 1 ? '' : 's'}. Please read ${n === 1 ? 'it' : 'them'} and reply to this email saying what action you will take and by when. If you disagree with an observation, please tell us why.`
          : 'There were no findings and no observations, so there is nothing you need to do. Please keep the report for your records.'}\n\nIf you have any questions, just reply to this email.\n\nKind regards,\nLenguax`,
        attachments: [{ filename: name, content: pdf.toString('base64') }],
      })
      if (!ok) throw new HttpsError('unavailable', 'The email could not be sent. Please try again.')
      await ref.update({
        sendingSince: null, changedSinceIssue: false,
        issues: [...report.issues, {
          ref: data.ref, day: data.reportDay, by: me.name, to: centre.auditorEmail, sentAt: now(), findings: data.findings,
          otherSourcesChecked: true, file: { id, name, path, size: pdf.length },
        }],
      })
    } catch (err) {
      await ref.update({ sendingSince: null }).catch(() => {})
      if (err instanceof HttpsError) await bucket().file(path).delete({ ignoreNotFound: true })
      else console.error('oversightIssue failed', ref.id, err)
      throw err
    }
    return { to: centre.auditorEmail, ref: data.ref }
  })

  const oversightFileUrl = onCall(async request => {
    await assertAdmin(request)
    const { ref } = args(request)
    const file = (await ref.get()).data()?.issues?.at(-1)?.file
    if (!file) throw new HttpsError('not-found', 'File not found')
    return { url: await signedUrl(file.path, file.name) }
  })

  return { oversightList, oversightSave, oversightPreview, oversightIssue, oversightFileUrl }
}
Object.assign(module.exports, { auditFor, flagsFor, problemFor })
