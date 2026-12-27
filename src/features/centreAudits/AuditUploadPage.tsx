import { useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { httpsCallable } from 'firebase/functions'
import { Download, FileText, X } from 'lucide-react'
import { functions } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { errorText, showDay, showSize, type AuditFile, type CentreAudit } from './types'

// Public page, reached from the private link in a centre's audit email. It
// never touches Firestore: everything goes through functions that check the
// link's token.
interface Info {
  centreName: string; dueDate: string; status: CentreAudit['status']; returnNote: string
  files: AuditFile[]; formUrl: string | null; formName: string | null
}
type Link = { auditId: string; token: string }
const infoFn = httpsCallable<Link, Info>(functions, 'auditUploadInfo')
const uploadFn = httpsCallable<Link & { name: string; data: string }, AuditFile>(functions, 'auditUploadFile', { timeout: 120000 })
const removeFn = httpsCallable<Link & { fileId: string }, unknown>(functions, 'auditRemoveFile')
const submitFn = httpsCallable<Link & { submittedBy: string }, { confirmed: boolean }>(functions, 'auditSubmit')

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(new Error(`Couldn’t read ${file.name}`))
  r.readAsDataURL(file)
})

export function AuditUploadPage() {
  const { auditId = '', token = '' } = useParams()
  const [info, setInfo] = useState<Info | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ confirmed: boolean } | null>(null)

  useEffect(() => {
    infoFn({ auditId, token }).then(r => setInfo(r.data)).catch(e => setError(errorText(e)))
  }, [auditId, token])

  async function addFiles(files: File[]) {
    setError('')
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) { setError(`${file.name} is over 15 MB. Please upload a smaller copy.`); continue }
      setBusy(`Uploading ${file.name}…`)
      try {
        const { data } = await uploadFn({ auditId, token, name: file.name, data: await readBase64(file) })
        setInfo(i => i && { ...i, files: [...i.files, data] })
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
      setInfo(i => i && { ...i, files: i.files.filter(f => f.id !== fileId) })
    } catch (e) { setError(errorText(e)) }
    setBusy('')
  }

  async function submit() {
    setError('')
    setBusy('Sending…')
    try { setDone((await submitFn({ auditId, token, submittedBy: name.trim() })).data) }
    catch (e) { setError(errorText(e)) }
    setBusy('')
  }

  const page = (children: ReactNode) => (
    <div className="min-h-screen bg-[#f5f7f9] flex flex-col items-center p-6 sm:pt-16">
      <main className="w-full max-w-lg space-y-6">
        <div className="text-center space-y-1">
          <p className="text-2xl font-semibold text-[#00528C]">Lenguax</p>
          <h1 className="text-sm text-muted-foreground">Annual centre audit</h1>
        </div>
        <div className="bg-white rounded-lg border shadow-sm p-6 space-y-5">{children}</div>
      </main>
    </div>
  )

  if (!info) return page(error ? <p role="alert">{error}</p> : <p className="text-muted-foreground">Loading…</p>)
  if (done || info.status === 'received') return page(
    <div className="space-y-2" role="status">
      <h2 className="text-lg font-semibold">Audit received</h2>
      <p>Thank you. We have the audit for {info.centreName} and will email you once it has been signed off.</p>
      {done?.confirmed && <p className="text-muted-foreground">We’ve also emailed a confirmation to the Local Auditor.</p>}
    </div>
  )
  if (info.status === 'signed_off') return page(<p>The audit for {info.centreName} has been signed off. There’s nothing more to do.</p>)

  return page(
    <>
      <div>
        <h2 className="text-lg font-semibold">{info.centreName}</h2>
        <p className="text-muted-foreground">Due {showDay(info.dueDate)}</p>
      </div>
      {info.returnNote && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-medium">Changes needed</p>
          <p className="whitespace-pre-wrap">{info.returnNote}</p>
          <p className="mt-1">Please upload the complete audit again.</p>
        </div>
      )}
      {info.formUrl && (
        <a href={info.formUrl} className="inline-flex items-center gap-1.5 text-sm text-[#00528C] underline">
          <Download className="size-4" /> Download the blank form ({info.formName})
        </a>
      )}
      <div className="space-y-2">
        <Label htmlFor="audit-files">Completed audit</Label>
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
      <div className="space-y-1">
        <Label htmlFor="audit-by">Your name</Label>
        <Input id="audit-by" value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} />
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button className="w-full" disabled={!!busy || !info.files.length || !name.trim()} onClick={submit}>{busy || 'Send audit to Lenguax'}</Button>
    </>
  )
}
