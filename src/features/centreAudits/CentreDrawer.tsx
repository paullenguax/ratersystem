import { useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { CloudUpload, FileText } from 'lucide-react'
import type { MsConnection } from '@/lib/useMsConnection'
import { copyAuditToSharePoint } from './sharePoint'
import { db, functions } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { addYear, errorText, showDay, showSize, showTime, EMAIL_RE, FEEDBACK_QUESTIONS, type AuditCentre, type AuditFile, type CentreAudit, type FeedbackKey } from './types'

type Decision = 'sign_off' | 'non_standard' | 'return'
const sendNowFn = httpsCallable<{ centreId: string; message?: string }, { to: string }>(functions, 'auditSendNow')
const uploadLinkFn = httpsCallable<{ centreId: string }, { url: string }>(functions, 'auditUploadLink')
const fileUrlFn = httpsCallable<{ auditId: string; fileId: string }, { url: string }>(functions, 'auditFileUrl')
const newLinkFn = httpsCallable<{ centreId: string }, { ok: boolean }>(functions, 'auditNewLink')
const deleteFn = httpsCallable<{ centreId: string }, { ok: boolean; audits: number }>(functions, 'auditDeleteCentre')
const reviewFn = httpsCallable<{ auditId: string; decision: Decision; message: string; nextDue?: string }, { emailed: boolean }>(functions, 'auditReview')

const EMAIL_KIND: Record<string, string> = {
  request: 'Audit requested', reminder: 'Reminder', personal: 'Personal reminder',
  received: 'Receipt confirmed', non_standard: 'Non-Standard: action requested', evidence: 'Evidence reminder', returned: 'Changes requested', signed_off: 'Sign-off confirmed',
  welcome: 'Welcome email, with the counter-signed copies',
}

interface Props { centre?: AuditCentre; audit?: CentreAudit; past: CentreAudit[]; ms: MsConnection; spFolder: string; readOnly?: boolean; onClose: () => void }

// What a new centre's initial audit adds: the Training Course Record as sent
// and as counter-signed, and the Local Auditor's feedback on their training
function InitialAuditDetails({ audit, files }: { audit: CentreAudit; files: (fs: AuditFile[]) => ReactNode }) {
  const record = [audit.trainingRecordSigned, audit.trainingRecord].filter((f): f is AuditFile => !!f)
  return (
    <div className="space-y-2 rounded-md border border-[#B3C8D9] bg-[#00528C]/5 p-3">
      <p><strong>Initial audit.</strong> {audit.trainerName ? `Trained by ${audit.trainerName}.` : ''}</p>
      {record.length ? files(record) : <p className="text-muted-foreground">No Training Course Record yet.</p>}
      {audit.feedback ? (
        <div className="space-y-1">
          <p>Training feedback from {audit.feedback.by || 'the Local Auditor'}, {showTime(audit.feedback.at)} (1 = totally satisfied, 5 = totally dissatisfied):</p>
          <ul className="space-y-1">
            {(Object.keys(FEEDBACK_QUESTIONS) as FeedbackKey[]).map(k => (
              <li key={k}><strong>{audit.feedback!.ratings[k]}</strong> {FEEDBACK_QUESTIONS[k]}{audit.feedback!.comments[k] && <span className="block text-muted-foreground whitespace-pre-wrap">{audit.feedback!.comments[k]}</span>}</li>
            ))}
          </ul>
        </div>
      ) : audit.status === 'signed_off' && <p className="text-muted-foreground">No training feedback yet. The welcome email asked for it.</p>}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3 border-t pt-4"><h3 className="font-medium">{title}</h3>{children}</section>
}

export function CentreDrawer({ centre, audit, past, ms, spFolder, readOnly = false, onClose }: Props) {
  const queryClient = useQueryClient()
  // What the form was loaded with (or last saved as). Save writes only what
  // differs from it, so a drawer left open can't put back a due date that a
  // sign-off has since moved on.
  const [base, setBase] = useState(() => ({
    name: centre?.name ?? '', auditorName: centre?.auditorName ?? '', auditorEmail: centre?.auditorEmail ?? '',
    ccEmail: centre?.ccEmail ?? '', nextDue: centre?.nextDue ?? '', notes: centre?.notes ?? '',
    code: centre?.code ?? '', administrators: centre?.administrators ?? '', raters: centre?.raters ?? '', interlocutors: centre?.interlocutors ?? '',
    active: centre?.active ?? true, remindersPaused: centre?.remindersPaused ?? false,
    // A centre added here is new, so its first audit is the initial one
    initialAudit: centre ? centre.initialAudit === true : true,
  }))
  const [form, setForm] = useState(base)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [personal, setPersonal] = useState<string | null>(null)
  const [note, setNote] = useState('')
  // An initial audit sets the month of every audit after it
  const [nextDue, setNextDue] = useState(audit ? addYear(audit.kind === 'initial' ? audit.auditDate ?? audit.form?.auditDate ?? audit.dueDate : audit.dueDate) : '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }))
  const changedKeys = (f: typeof form) => (Object.keys(f) as (keyof typeof form)[]).filter(k => f[k] !== base[k])
  const dirty = !!centre && changedKeys(form).length > 0

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setMessage(null)
    try {
      const text = await action()
      await queryClient.invalidateQueries({ queryKey: ['centre-audits'] })
      setMessage({ ok: true, text })
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const payload = { ...form, name: form.name.trim(), auditorName: form.auditorName.trim(), auditorEmail: form.auditorEmail.trim().toLowerCase(), ccEmail: form.ccEmail.trim().toLowerCase(), notes: form.notes.trim(), code: form.code.trim(), administrators: form.administrators.trim(), raters: form.raters.trim(), interlocutors: form.interlocutors.trim() }
    if (!payload.name) return setMessage({ ok: false, text: 'Enter the centre’s name' })
    for (const e of [payload.auditorEmail, payload.ccEmail]) {
      if (e && !EMAIL_RE.test(e)) return setMessage({ ok: false, text: `${e} isn’t a valid email address` })
    }
    await run(async () => {
      if (!centre) {
        await addDoc(collection(db, 'audit_centres'), { ...payload, currentAuditId: null, createdAt: serverTimestamp() })
        onClose()
        return 'Saved'
      }
      const keys = changedKeys(payload)
      if (!keys.length) { setForm(payload); return 'Nothing to save' }
      await updateDoc(doc(db, 'audit_centres', centre.id), Object.fromEntries(keys.map(k => [k, payload[k]])))
      setBase(payload)
      setForm(payload)
      // An audit that's already open follows the initial-audit tick (the
      // server does that whenever it opens one), so the auditor's page asks
      // for the Training Course Record
      if (keys.includes('initialAudit') && centre.currentAuditId) await uploadLinkFn({ centreId: centre.id })
      // A new auditor gets a new link; the old one stops working
      if (keys.includes('auditorEmail') && centre.currentAuditId) {
        await newLinkFn({ centreId: centre.id })
        return 'Saved. The upload link has been renewed for the new auditor, and the old one no longer works.'
      }
      return 'Saved'
    })
  }

  async function openFile(auditId: string, file: AuditFile) {
    setMessage(null)
    try {
      window.location.assign((await fileUrlFn({ auditId, fileId: file.id })).data.url)
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    }
  }

  const fileList = (auditId: string, files: AuditFile[]) => (
    <ul className="space-y-1">
      {[...new Map(files.map(f => [f.id, f])).values()].map(f => (
        <li key={f.id}>
          <button type="button" onClick={() => openFile(auditId, f)} className="inline-flex items-center gap-1.5 text-left text-primary hover:underline">
            <FileText className="size-4 shrink-0" /> {f.name} <span className="text-xs text-muted-foreground">{showSize(f.size)}</span>
          </button>
        </li>
      ))}
    </ul>
  )

  const spConnected = ms.status === 'connected'
  const copyNow = async (auditId: string) => {
    const { count } = await copyAuditToSharePoint(auditId, spFolder)
    return `${count} file${count === 1 ? '' : 's'} copied to SharePoint.`
  }
  // Where the audit's files are in SharePoint, or a button to put them there
  const sharePointLine = (a: CentreAudit) => (
    <div className="flex items-center gap-3 flex-wrap text-sm">
      {a.sharePoint && <a href={a.sharePoint.folderUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">In SharePoint ({showTime(a.sharePoint.at)})</a>}
      {!readOnly && <Button size="sm" variant="outline" disabled={busy || !spConnected} title={spConnected ? undefined : 'Connect to SharePoint at the top of the page first'}
        onClick={() => run(() => copyNow(a.id))}>
        <CloudUpload className="size-4 mr-1" /> {a.sharePoint ? 'Copy to SharePoint again' : 'Save to SharePoint'}
      </Button>}
    </div>
  )

  function review(decision: Decision) {
    if (!audit) return
    if (decision !== 'sign_off' && !note.trim()) {
      setMessage({ ok: false, text: decision === 'return' && evidence ? 'Write in the note what further evidence the centre needs to send.' : decision === 'return' ? 'Write in the note what’s missing or needs correcting. It’s emailed to the auditor.' : 'Write in the note what action the centre must take. It’s emailed to the auditor with the signed copy.' })
      noteRef.current?.focus()
      return
    }
    if (decision === 'sign_off' && !confirm(initial
      ? `Sign off the initial audit for ${centre?.name}? The Training Course Record and the audit will be counter-signed, and the auditor sent the welcome email with both. This can’t be undone.`
      : `Sign off the audit for ${centre?.name}? The auditor will be emailed the signed copy. This can’t be undone.`)) return
    if (decision === 'non_standard' && !confirm(`Sign this audit as Non-Standard? The auditor will be emailed the signed copy and your note, and asked for evidence.`)) return
    run(async () => {
      const { data } = await reviewFn({ auditId: audit.id, decision, message: note.trim(), ...(decision === 'sign_off' && { nextDue }) })
      if (decision === 'sign_off') { set({ nextDue }); setBase(b => ({ ...b, nextDue })) }
      setNote('')
      let sp = ''
      if (decision !== 'return') {
        if (!spConnected) sp = ' Not copied to SharePoint, as you aren’t connected: use Save to SharePoint once you are.'
        else {
          try { sp = ` ${await copyNow(audit.id)}` }
          catch (e) { sp = ` Copying to SharePoint failed (${errorText(e)}). Use Save to SharePoint to try again.` }
        }
      }
      return `${decision === 'sign_off' ? initial ? 'Signed off, and the welcome email sent' : 'Signed off' : decision === 'non_standard' ? 'Signed as Non-Standard' : 'Sent back to the centre'}.${data.emailed ? '' : ' The email to the auditor didn’t go, so let them know yourself.'}${sp}`
    })
  }

  const initial = audit?.kind === 'initial'
  const canSend = !!centre?.auditorEmail && !!centre.nextDue && centre.active && !dirty
  const evidence = audit?.result === 'non_standard'
  const waiting = !audit || audit.status !== 'received'

  return (
    <Sheet open onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto p-6">
        <SheetHeader className="p-0"><SheetTitle>{centre?.name ?? 'Add centre'}</SheetTitle></SheetHeader>
        {message && <p role="status" className={`rounded-md border px-3 py-2 ${message.ok ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{message.text}</p>}

        {audit?.status === 'received' && (
          <Section title={readOnly ? 'Waiting for sign-off' : initial ? 'Review and sign off the initial audit' : 'Review and sign off'}>
            {initial && !evidence && <InitialAuditDetails audit={audit} files={fs => fileList(audit.id, fs)} />}
            <p>Uploaded by <strong>{audit.submittedBy}</strong>, {showTime(audit.submittedAt)}. Due {showDay(audit.dueDate)}.</p>
            {evidence && <p>Evidence of the action required: {audit.returnNote}</p>}
            {fileList(audit.id, audit.files)}
            {!evidence && !audit.form && audit.auditDate && <p>Audit carried out {showDay(audit.auditDate)}. The centre uploaded its own form.</p>}
            {!evidence && audit.form && (
              <>
                <p>Audit carried out {showDay(audit.form.auditDate)}. Declaration {audit.form.declaration}: {audit.form.declaration === 'A' ? 'all procedures met' : 'errors noted will be resolved before the next test day'}.</p>
                {audit.exceptions?.length ? (
                  <ul className="rounded-md border divide-y">
                    {audit.exceptions.map(x => (
                      <li key={x.id} className="px-3 py-2">
                        <p><strong>{x.result === 'no' ? 'No' : 'N/A'}:</strong> {x.label}</p>
                        <p className="text-muted-foreground">{x.comment}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p>Every question was answered Yes. Comments are in the form.</p>}
              </>
            )}
            {!readOnly && <>
            <div className="space-y-1">
              <Label htmlFor="audit-note">Note {!evidence && <span className="font-normal text-muted-foreground">(needed for Non-Standard or sending back)</span>}</Label>
              <Textarea id="audit-note" ref={noteRef} value={note} onChange={e => setNote(e.target.value)} rows={3} />
              <p className="text-xs text-muted-foreground">Sent to the auditor unless you sign off, when it’s kept on our record only.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-next">Next audit due</Label>
              <Input id="audit-next" type="date" value={nextDue} onChange={e => setNextDue(e.target.value)} className="w-44" />
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button disabled={busy || !nextDue} onClick={() => review('sign_off')}>{evidence ? 'Accept evidence and sign off' : 'Sign off as Standard'}</Button>
              {!evidence && <Button variant="outline" disabled={busy} onClick={() => review('non_standard')}>Sign as Non-Standard</Button>}
              <Button variant="outline" disabled={busy} onClick={() => review('return')}>{evidence ? 'Ask for more evidence' : 'Send back as incomplete'}</Button>
            </div>
            {!evidence && <p className="text-xs text-muted-foreground">Non-Standard is a result: the centre must act and send evidence. Send back only if the form can’t be reviewed as it is.</p>}
            {initial && <p className="text-xs text-muted-foreground">Signing off counter-signs the Training Course Record with your signature (set it in Settings), and emails the auditor the welcome email with both signed copies and a link to rate their training.</p>}
            </>}
          </Section>
        )}

        {centre && waiting && (
          <Section title={evidence ? 'Waiting for evidence' : audit ? 'Waiting for the audit' : 'This year’s audit'}>
            <p className="text-muted-foreground">
              {audit
                ? audit.lastEmailedDay ? `Last emailed ${showDay(audit.lastEmailedDay)}.` : 'Nothing has been emailed yet.'
                : centre.nextDue ? `Due ${showDay(centre.nextDue)}. It isn’t open yet; sending a request now opens it early.` : 'Set a due date below first.'}
            </p>
            {audit?.lastEmailError && <p className="text-destructive">{audit.lastEmailError}. Check the address below.</p>}
            {audit?.status === 'returned' && <p>{evidence ? 'Action required' : 'Changes requested'} by {audit.returnedBy}: {audit.returnNote}</p>}
            {audit?.signedCopy && fileList(audit.id, [audit.signedCopy])}
            {audit?.signedCopy && sharePointLine(audit)}
            {initial && <InitialAuditDetails audit={audit} files={fs => fileList(audit.id, fs)} />}
            {readOnly ? null : personal === null ? (
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" disabled={busy || !canSend} onClick={() => confirm(`Email ${centre.auditorEmail} now?`) && run(async () => `Sent to ${(await sendNowFn({ centreId: centre.id })).data.to}`)}>
                  {audit?.lastEmailedDay ? 'Send reminder now' : 'Send request now'}
                </Button>
                <Button size="sm" variant="outline" disabled={busy || !canSend} onClick={() => setPersonal('')}>Write personal reminder</Button>
                <Button size="sm" variant="outline" disabled={busy || !centre.nextDue || dirty} onClick={() => run(async () => {
                  const { url } = (await uploadLinkFn({ centreId: centre.id })).data
                  try { await navigator.clipboard.writeText(url) } catch { return url }
                  return 'Upload link copied'
                })}>Copy upload link</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="audit-personal">Personal reminder</Label>
                <Textarea id="audit-personal" rows={5} value={personal} onChange={e => setPersonal(e.target.value)} />
                <p className="text-xs text-muted-foreground">Starts “Dear {centre.auditorName || 'Local Auditor'},” and ends with the upload link and “Kind regards, Lenguax”. Replies come to you.</p>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || !personal.trim()} onClick={() => run(async () => {
                    const { to } = (await sendNowFn({ centreId: centre.id, message: personal.trim() })).data
                    setPersonal(null)
                    return `Sent to ${to}`
                  })}>Send to {centre.auditorEmail}</Button>
                  <Button size="sm" variant="outline" onClick={() => setPersonal(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </Section>
        )}

        <Section title="Centre details">
          <fieldset disabled={readOnly} className="space-y-3">
          {([['name', 'Centre name', 'text'], ['auditorName', 'Local Auditor', 'text'], ['auditorEmail', 'Auditor’s email', 'email'], ['ccEmail', 'Copy emails to (optional)', 'email'], ['nextDue', 'Audit due', 'date']] as const).map(([k, label, type]) => (
            <div key={k} className="space-y-1">
              <Label htmlFor={`centre-${k}`}>{label}</Label>
              <Input id={`centre-${k}`} type={type} value={form[k]} onChange={e => set({ [k]: e.target.value })} className={type === 'date' ? 'w-44' : ''} />
            </div>
          ))}
          <h4 className="pt-2 text-muted-foreground">For the Oversight Report</h4>
          {([['code', 'Centre code (used in the reference number)', 12], ['administrators', 'TEAC Administrator(s)', 400], ['raters', 'TEAC Rater(s)', 400], ['interlocutors', 'TEAC Interlocutor(s)', 400]] as const).map(([k, label, max]) => (
            <div key={k} className="space-y-1">
              <Label htmlFor={`centre-${k}`}>{label}</Label>
              <Input id={`centre-${k}`} value={form[k]} maxLength={max} onChange={e => set({ [k]: e.target.value })} className={k === 'code' ? 'w-44' : ''} />
            </div>
          ))}
          <div className="space-y-1">
            <Label htmlFor="centre-notes">Notes (only we see these)</Label>
            <Textarea id="centre-notes" rows={2} value={form.notes} onChange={e => set({ notes: e.target.value })} />
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.remindersPaused} onChange={e => set({ remindersPaused: e.target.checked })} /> Pause automatic reminders for this centre</label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={form.initialAudit} disabled={!!audit?.submittedAt} onChange={e => set({ initialAudit: e.target.checked })} /> <span>New centre: its next audit is the initial audit, sent with the Local Auditor Training Course Record. Signing it off sends the welcome email.</span></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={!form.active} onChange={e => set({ active: !e.target.checked })} /> Inactive: no longer needs audits</label>
          </fieldset>
          {!readOnly && (
            <div className="flex items-center justify-between gap-2">
              <Button onClick={save} disabled={busy || (!!centre && !dirty)}>{centre ? 'Save details' : 'Add centre'}</Button>
              {/* For a test or mistaken entry: the server refuses once a sign-off or Oversight Report is on record */}
              {centre && (
                <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() =>
                  confirm(`Delete ${centre.name}, with any audit not yet signed off and its uploaded files? This can’t be undone.`) && run(async () => {
                    await deleteFn({ centreId: centre.id })
                    onClose()
                    return 'Deleted'
                  })}>Delete centre</Button>
              )}
            </div>
          )}
        </Section>

        {!!audit?.history.length && (
          <Section title="Earlier uploads this year">
            {audit.history.map((h, i) => (
              <div key={i} className="space-y-1">
                <p>{h.submittedBy}, {showTime(h.submittedAt)}. {h.returnedBy} asked for: {h.returnNote}</p>
                {fileList(audit.id, h.signedCopy ? [...h.files, h.signedCopy] : h.files)}
              </div>
            ))}
          </Section>
        )}
        {!!audit?.emailLog.length && (
          <Section title="Emails sent">
            <ul className="space-y-1 text-muted-foreground">
              {[...audit.emailLog].reverse().map((e, i) => <li key={i}>{showTime(e.at)}: {EMAIL_KIND[e.kind] ?? e.kind}{e.by ? `, from ${e.by}` : ''}</li>)}
            </ul>
          </Section>
        )}
        {past.length > 0 && (
          <Section title="Signed-off audits">
            {past.map(a => (
              <div key={a.id} className="space-y-1">
                <p>{a.kind === 'initial' ? 'Initial audit, due' : 'Due'} {showDay(a.dueDate)}. {a.result === 'non_standard' ? 'Non-Standard, action completed' : 'Standard'}. Signed off by {a.signedOffBy}, {showTime(a.signedOffAt)}.{a.signOffNote ? ` Note: ${a.signOffNote}` : ''}</p>
                {a.kind === 'initial' && <InitialAuditDetails audit={a} files={fs => fileList(a.id, fs)} />}
                {fileList(a.id, [...(a.signedCopy ? [a.signedCopy] : []), ...a.files, ...a.history.flatMap(h => h.files)])}
                {sharePointLine(a)}
              </div>
            ))}
          </Section>
        )}
      </SheetContent>
    </Sheet>
  )
}
