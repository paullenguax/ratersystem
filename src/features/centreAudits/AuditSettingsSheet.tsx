import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { doc, setDoc } from 'firebase/firestore'
import { ref, uploadBytes } from 'firebase/storage'
import { httpsCallable } from 'firebase/functions'
import { db, functions, storage } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorText, EMAIL_RE, type AuditSettings } from './types'

type Preview = { today: string; emails: { to: string; cc: string; subject: string; text: string }[] }
const previewFn = httpsCallable<void, Preview>(functions, 'auditPreviewRun')
const signatureFn = httpsCallable<{ action: 'get' | 'set' | 'remove'; name?: string; data?: string }, { url: string | null }>(functions, 'auditSignature')

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(new Error(`Couldn’t read ${file.name}`))
  r.readAsDataURL(file)
})

export function AuditSettingsSheet({ settings, onClose }: { settings: AuditSettings; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [before, setBefore] = useState(settings.reminderDays.filter(d => d <= 0).map(d => -d).join(', '))
  const [after, setAfter] = useState(settings.reminderDays.filter(d => d > 0).join(', '))
  const [escalate, setEscalate] = useState(String(settings.escalateAfterDays))
  const [signOff, setSignOff] = useState(String(settings.signOffWithinDays))
  const [lead, setLead] = useState(settings.leadAuditor)
  const [signers, setSigners] = useState(settings.signOffEmails.join(', '))
  const [alerts, setAlerts] = useState(settings.alertEmails.join(', '))
  const [replyTo, setReplyTo] = useState(settings.replyTo)
  const [spFolder, setSpFolder] = useState(settings.sharePointFolder)
  const [welcomeCc, setWelcomeCc] = useState((settings.welcomeCc ?? []).join(', '))
  // undefined while loading; null if there's none
  const [signature, setSignature] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    signatureFn({ action: 'get' }).then(({ data }) => setSignature(data.url)).catch(() => setSignature(null))
  }, [])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function run(label: string, action: () => Promise<string>) {
    setBusy(label)
    setMessage(null)
    try {
      const text = await action()
      setMessage(text ? { ok: true, text } : null)
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    } finally {
      setBusy('')
    }
  }

  async function store(patch: Partial<AuditSettings>) {
    await setDoc(doc(db, 'config', 'audits'), patch, { merge: true })
    await queryClient.invalidateQueries({ queryKey: ['centre-audits'] })
  }

  const save = () => run('save', async () => {
    const list = (s: string) => s.split(/[,;\s]+/).filter(Boolean)
    const days = (s: string) => list(s).map(x => {
      if (!/^\d{1,3}$/.test(x)) throw new Error(`“${x}” isn’t a number of days`)
      return Number(x)
    })
    const reminderDays = [...days(before).map(d => d === 0 ? 0 : -d), ...days(after)].sort((a, b) => a - b)
    if (!reminderDays.length) throw new Error('Enter at least one reminder day')
    const [escalateAfterDays] = days(escalate)
    const [signOffWithinDays] = days(signOff)
    if (escalateAfterDays === undefined || signOffWithinDays === undefined) throw new Error('Fill in both alert times')
    const alertEmails = list(alerts)
    const signOffEmails = list(signers).map(e => e.toLowerCase())
    const welcomeCcList = list(welcomeCc).map(e => e.toLowerCase())
    for (const e of [...alertEmails, ...signOffEmails, ...welcomeCcList, ...(replyTo.trim() ? [replyTo.trim()] : [])]) if (!EMAIL_RE.test(e)) throw new Error(`${e} isn’t a valid email address`)
    await store({ reminderDays, escalateAfterDays, signOffWithinDays, signOffEmails, leadAuditor: lead.trim() || 'Paul Read', alertEmails, replyTo: replyTo.trim(), sharePointFolder: spFolder.split('/').map(s => s.trim()).filter(Boolean).join('/') || 'Centre Audits', welcomeCc: welcomeCcList })
    setPreview(null)
    return 'Settings saved'
  })

  const uploadForm = (file: File) => run('form', async () => {
    const path = `audit-form/${Date.now()}.${file.name.split('.').pop()?.toLowerCase()}`
    await uploadBytes(ref(storage, path), file)
    await store({ form: { path, name: file.name } })
    return 'Blank form updated'
  })

  const uploadSignature = (file: File) => run('signature', async () => {
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose an image of up to 2 MB')
    setSignature((await signatureFn({ action: 'set', name: file.name, data: await readBase64(file) })).data.url)
    return 'Signature saved'
  })

  const field = (id: string, label: string, value: string, onChange: (v: string) => void, help?: string) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={e => onChange(e.target.value)} />
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  )

  return (
    <Sheet open onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto p-6">
        <SheetHeader className="p-0"><SheetTitle>Audit settings</SheetTitle></SheetHeader>
        {message && <p role="status" className={message.ok ? 'text-teal-800' : 'text-destructive'}>{message.text}</p>}

        {field('set-before', 'Email centres this many days before the due date', before, setBefore, 'The first of these opens the year’s audit and sends the request.')}
        {field('set-after', 'Then this many days after it', after, setAfter)}
        {field('set-escalate', 'Tell us a personal reminder is needed after this many days overdue', escalate, setEscalate)}
        {field('set-signoff', 'Remind us to sign off after this many days', signOff, setSignOff, 'The form promises centres their signed copy within 5 days.')}
        {field('set-signers', 'Who can give the audit result', signers, setSigners, 'Their RaterSystem sign-in address. If empty, any admin can.')}
        {field('set-lead', 'Lead Auditor named on Oversight Reports', lead, setLead)}
        {field('set-alerts', 'Who gets our alerts', alerts, setAlerts, 'Separate addresses with commas. If empty, paul@lenguax.com.')}
        {field('set-reply', 'Centres’ replies go to', replyTo, setReplyTo, 'If empty, paul@lenguax.com.')}
        {field('set-welcome', 'Copy welcome emails to', welcomeCc, setWelcomeCc, 'Sent when a new centre’s initial audit is signed off. The trainer, say. Separate addresses with commas.')}
        {field('set-sharepoint', 'SharePoint folder (SUPERADMIN site)', spFolder, setSpFolder, 'Each centre’s files go in this folder, then the centre’s name, then the year.')}
        <div><Button onClick={save} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save settings'}</Button></div>

        <div className="space-y-2 border-t pt-4">
          <Label htmlFor="set-signature">Your signature</Label>
          <p className="text-muted-foreground">Put on the signed copies you send: audits, and the Training Course Records you counter-sign. Without one, they say “Signed electronically” only.</p>
          {signature === undefined ? <p className="text-muted-foreground">Loading…</p> : signature
            ? <img src={signature} alt="Your signature" className="h-16 w-auto rounded border bg-white p-1" />
            : <p>None yet.</p>}
          <Input id="set-signature" type="file" accept=".png,.jpg,.jpeg" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadSignature(f) }} />
          <p className="text-xs text-muted-foreground">PNG or JPG. A PNG with a see-through background looks best.</p>
          {signature && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => confirm('Remove your signature?') && run('signature', async () => { await signatureFn({ action: 'remove' }); setSignature(null); return 'Signature removed' })}>Remove</Button>}
        </div>

        <div className="space-y-1 border-t pt-4">
          <Label htmlFor="set-form">Blank audit form</Label>
          <p className="text-muted-foreground">{settings.form ? `Centres can download: ${settings.form.name}` : 'None yet. Add one and centres can download it from the upload page.'}</p>
          <Input id="set-form" type="file" accept=".pdf,.doc,.docx,.xlsx" disabled={!!busy} onChange={e => e.target.files?.[0] && uploadForm(e.target.files[0])} />
        </div>

        <div className="space-y-3 border-t pt-4">
          <h3 className="font-medium">Automatic reminders: {settings.remindersOn ? 'on' : 'off'}</h3>
          <p className="text-muted-foreground">They go out at 8 am UK time. Check what would be sent before you turn them on.</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={!!busy} onClick={() => run('preview', async () => { setPreview((await previewFn()).data); return '' })}>{busy === 'preview' ? 'Checking…' : 'Preview today’s emails'}</Button>
            {settings.remindersOn
              ? <Button variant="outline" disabled={!!busy} onClick={() => run('toggle', async () => { await store({ remindersOn: false }); return 'Automatic reminders are off' })}>Turn off</Button>
              : <Button disabled={!!busy || !preview} onClick={() => confirm('Turn on automatic reminders? Centres will be emailed from the next 8 am run.') && run('toggle', async () => { await store({ remindersOn: true }); return 'Automatic reminders are on' })}>Turn on</Button>}
          </div>
          {preview && (preview.emails.length === 0 ? <p>Nothing is due to be sent today.</p> : (
            <div className="space-y-2">
              <p>{preview.emails.length} email{preview.emails.length === 1 ? '' : 's'} would go out today. None has been sent.</p>
              {preview.emails.map((e, i) => (
                <details key={i} className="rounded-md border px-3 py-2">
                  <summary className="cursor-pointer"><span className="font-medium">{e.subject}</span> to {e.to}{e.cc && `, copy to ${e.cc}`}</summary>
                  <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{e.text}</p>
                </details>
              ))}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}
