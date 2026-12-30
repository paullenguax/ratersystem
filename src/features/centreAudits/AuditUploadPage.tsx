import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { httpsCallable } from 'firebase/functions'
import { Download, FileText, X } from 'lucide-react'
import { functions } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuditFormFields } from './AuditFormFields'
import { errorText, londonDay, showDay, showSize, type AuditFile, type AuditForm, type CentreAudit, type FormDefinition } from './types'
import logo from '@/assets/lenguax-wordmark.png'

// Public page, reached from the private link in a centre's audit email. It
// never touches Firestore: everything goes through functions that check the
// link's token.
interface Info {
  centreName: string; dueDate: string; status: CentreAudit['status']; returnNote: string; evidenceOnly: boolean
  files: AuditFile[]; form: FormDefinition; draft: AuditForm | null; formUrl: string | null; formName: string | null
  // A new centre's first audit: the Training Course Record goes with it
  initial: boolean; trainingRecord: AuditFile | null; trainerName: string
}
type Link = { auditId: string; token: string }
type Mode = 'form' | 'upload'
const infoFn = httpsCallable<Link, Info>(functions, 'auditUploadInfo')
const uploadFn = httpsCallable<Link & { name: string; data: string; slot?: 'training' }, AuditFile>(functions, 'auditUploadFile', { timeout: 120000 })
const removeFn = httpsCallable<Link & { fileId: string }, unknown>(functions, 'auditRemoveFile')
const saveDraftFn = httpsCallable<Link & { form: AuditForm }, unknown>(functions, 'auditSaveDraft')
const submitFn = httpsCallable<Link & { submittedBy: string; mode: Mode; auditDate?: string; form?: AuditForm; signed?: boolean; trainerName?: string }, { confirmed: boolean }>(functions, 'auditSubmit')

const EMPTY: AuditForm = { auditDate: '', declaration: null, answers: {} }

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(new Error(`Couldn’t read ${file.name}`))
  r.readAsDataURL(file)
})

export function AuditUploadPage() {
  const { auditId = '', token = '' } = useParams()
  const [info, setInfo] = useState<Info | null>(null)
  const [mode, setMode] = useState<Mode>('form')
  const [form, setForm] = useState<AuditForm>(EMPTY)
  const [saved, setSaved] = useState<'saved' | 'saving' | 'failed' | ''>('')
  const [showMissing, setShowMissing] = useState(false)
  const [name, setName] = useState('')
  const [trainer, setTrainer] = useState('')
  const [signed, setSigned] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ confirmed: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const needsRecord = !!info?.initial && !info.evidenceOnly
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    infoFn({ auditId, token }).then(({ data }) => {
      setInfo(data)
      setTrainer(data.trainerName)
      if (data.draft) setForm({ ...EMPTY, ...data.draft })
    }).catch(e => setError(errorText(e)))
    return () => clearTimeout(timer.current)
  }, [auditId, token])

  // Leaving with answers not saved yet: let the browser ask first
  useEffect(() => {
    if (saved !== 'saving' && saved !== 'failed') return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saved])

  function change(next: AuditForm) {
    setForm(next)
    setSaved('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      // One at a time, so an older save can't land on top of a newer one
      saving.current = saving.current.then(() => saveDraftFn({ auditId, token, form: next }))
        .then(() => setSaved('saved'), () => setSaved('failed'))
    }, 1200)
  }

  async function addFiles(files: File[], training = false) {
    setError('')
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) { setError(`${file.name} is over 15 MB. Please upload a smaller copy.`); continue }
      setBusy(`Uploading ${file.name}…`)
      try {
        const { data } = await uploadFn({ auditId, token, name: file.name, data: await readBase64(file), ...(training && { slot: 'training' as const }) })
        setInfo(i => i && (training ? { ...i, trainingRecord: data } : { ...i, files: [...i.files, data] }))
      } catch (e) {
        setError(`${file.name}: ${errorText(e)}`)
      }
    }
    setBusy('')
  }

  async function remove(fileId: string) {
    setError('')
    setBusy('Removing…')
    try {
      await removeFn({ auditId, token, fileId })
      setInfo(i => i && { ...i, files: i.files.filter(f => f.id !== fileId), trainingRecord: i.trainingRecord?.id === fileId ? null : i.trainingRecord })
    } catch (e) { setError(errorText(e)) }
    setBusy('')
  }

  async function submit(asForm: boolean) {
    setError('')
    setBusy('Sending…')
    clearTimeout(timer.current)
    await saving.current
    try {
      setDone((await submitFn({ auditId, token, submittedBy: name.trim(), mode: asForm ? 'form' : 'upload', ...(needsRecord && { trainerName: trainer.trim() }), ...(asForm ? { form, signed } : !info?.evidenceOnly && { auditDate: form.auditDate }) })).data)
      setSaved('')
    } catch (e) {
      setError(errorText(e))
      if (asForm) {
        change(form) // the pending save was cancelled above
        setShowMissing(true)
        setTimeout(() => document.querySelector('[data-missing]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
      }
    }
    setBusy('')
  }

  const page = (children: ReactNode) => (
    <div className="min-h-screen bg-[#f5f7f9] flex flex-col items-center p-4 sm:p-6 sm:pt-12">
      <main className="w-full max-w-2xl space-y-6">
        <div className="text-center space-y-1">
          <img src={logo} alt="Lenguax" className="mx-auto w-[180px] h-auto mb-6" />
          <h1 className="text-sm text-muted-foreground">{info?.initial ? 'Initial centre audit' : 'Annual centre audit'}</h1>
        </div>
        <div className="bg-white rounded-lg border shadow-sm p-5 sm:p-6 space-y-6">{children}</div>
      </main>
    </div>
  )

  if (!info) return page(error ? <p role="alert">{error}</p> : <p className="text-muted-foreground">Loading…</p>)
  if (done || info.status === 'received') return page(
    <div className="space-y-2" role="status">
      <h2 className="text-lg font-semibold">{info.evidenceOnly ? 'Evidence received' : 'Audit received'}</h2>
      <p>Thank you. We’ll review it and email the result for {info.centreName} within 5 days.</p>
      {done?.confirmed && <p className="text-muted-foreground">We’ve also emailed a confirmation to the Local Auditor.</p>}
    </div>
  )
  if (info.status === 'signed_off') return page(<p>The audit for {info.centreName} has been signed off. There’s nothing more to do.</p>)

  const online = !info.evidenceOnly && mode === 'form'
  const missingRecord = needsRecord && (!info.trainingRecord || !trainer.trim())
  const items = info.form.sections.flatMap(s => s.items)
  const answered = items.filter(i => form.answers[i.id]?.result).length

  return page(
    <>
      <div>
        <h2 className="text-lg font-semibold">{info.centreName}</h2>
        <p className="text-muted-foreground">Due {showDay(info.dueDate)}</p>
      </div>
      {info.returnNote && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-medium">{info.evidenceOnly ? 'Action required' : 'Changes needed'}</p>
          <p className="whitespace-pre-wrap">{info.returnNote}</p>
          {info.evidenceOnly && <p className="mt-1">Upload evidence that this has been done before your next test day. You don’t need to repeat the audit.</p>}
        </div>
      )}
      {!info.evidenceOnly && (
        <div className="grid grid-cols-2 rounded-md border overflow-hidden text-sm" role="group" aria-label="How to send the audit">
          {([['form', 'Fill in online'], ['upload', 'Upload a completed form']] as const).map(([m, label]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setError('') }} className={`px-3 py-2.5 ${mode === m ? 'bg-[#00528C] text-white font-medium' : 'hover:bg-muted'}`}>{label}</button>
          ))}
        </div>
      )}
      {online && (
        <>
          <div className="sticky top-0 z-10 -mx-5 sm:-mx-6 flex justify-between gap-3 border-b bg-white px-5 sm:px-6 py-2 text-sm">
            <span>{answered} of {items.length} answered</span>
            <span role="status" className={saved === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>
              {saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved. You can finish later with the same link' : saved === 'failed' ? 'Not saved. Check your connection' : 'Answers save as you go'}
            </span>
          </div>
          <AuditFormFields definition={info.form} form={form} showMissing={showMissing} onChange={change} />
        </>
      )}
      {!online && !info.evidenceOnly && (
        <div className="space-y-1">
          <Label htmlFor="audit-date">Date of the audit</Label>
          <Input id="audit-date" type="date" max={londonDay()} value={form.auditDate} onChange={e => change({ ...form, auditDate: e.target.value })} className="w-44" />
        </div>
      )}
      {!online && !info.evidenceOnly && info.formUrl && (
        <a href={info.formUrl} className="inline-flex items-center gap-1.5 text-sm text-[#00528C] underline">
          <Download className="size-4" /> Download the blank form ({info.formName})
        </a>
      )}
      <div className="space-y-2">
        <Label htmlFor="audit-files">{info.evidenceOnly ? 'Evidence' : online ? 'Attachments (optional): your Health & Safety policy if it’s new or has changed, and anything else you want to send' : 'Completed form, signed, and your Health & Safety policy if it’s new or has changed'}</Label>
        <Input
          id="audit-files" type="file" multiple disabled={!!busy} accept=".pdf,.doc,.docx,.xlsx,.jpg,.jpeg,.png"
          onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; addFiles(files) }}
        />
        <p className="text-xs text-muted-foreground">PDF, Word, Excel, JPG or PNG. Up to 10 files, 15 MB each.</p>
        {info.files.length > 0 && (
          <ul className="rounded-md border divide-y text-sm">
            {info.files.map(f => (
              <li key={f.id} className="flex items-center gap-2 px-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">{showSize(f.size)}</span>
                <button type="button" aria-label={`Remove ${f.name}`} disabled={!!busy} onClick={() => remove(f.id)}><X className="size-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {needsRecord && (
        <div className="space-y-3 rounded-md border p-4">
          <div>
            <h3 className="font-medium">Local Auditor Training Course Record</h3>
            <p className="text-sm text-muted-foreground">As this is {info.centreName}’s first audit, please send your Training Course Record, signed by you and your Lenguax trainer. We’ll counter-sign it and send you a copy.</p>
          </div>
          {info.trainingRecord ? (
            <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{info.trainingRecord.name}</span>
              <span className="text-xs text-muted-foreground">{showSize(info.trainingRecord.size)}</span>
              <button type="button" aria-label={`Remove ${info.trainingRecord.name}`} disabled={!!busy} onClick={() => remove(info.trainingRecord!.id)}><X className="size-4" /></button>
            </div>
          ) : (
            <div className="space-y-1">
              <Label htmlFor="audit-record">Training Course Record</Label>
              <Input id="audit-record" type="file" disabled={!!busy} accept=".pdf,.jpg,.jpeg,.png"
                onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; addFiles(files.slice(0, 1), true) }} />
              <p className="text-xs text-muted-foreground">One file: a PDF is best, with every page in it. Up to 15 MB.</p>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="audit-trainer">Your Lenguax trainer’s name</Label>
            <Input id="audit-trainer" value={trainer} maxLength={120} onChange={e => setTrainer(e.target.value)} />
          </div>
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="audit-by">{info.evidenceOnly ? 'Your name' : 'Local Auditor’s full name'}</Label>
        <Input id="audit-by" value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} />
      </div>
      {online && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={signed} onChange={e => setSigned(e.target.checked)} />
          <span>I carried out this audit, and I’m signing the form electronically.</span>
        </label>
      )}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button className="w-full" disabled={!!busy || !name.trim() || missingRecord || (online ? !signed : !info.files.length || (!info.evidenceOnly && !form.auditDate))} onClick={() => submit(online)}>
        {busy || (info.evidenceOnly ? 'Send evidence' : online ? 'Sign and send' : 'Send audit to Lenguax')}
      </Button>
    </>
  )
}
