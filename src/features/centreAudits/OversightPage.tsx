import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { httpsCallable } from 'firebase/functions'
import { ChevronLeft, Plus, X } from 'lucide-react'
import { doc, getDoc } from 'firebase/firestore'
import { db, functions } from '@/lib/firebase'
import { SharePointBar } from '@/components/SharePointBar'
import { useMsConnection, type MsConnection } from '@/lib/useMsConnection'
import { copyOversightToSharePoint } from './sharePoint'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { errorText, londonDay, showDay, DEFAULT_SETTINGS } from './types'

interface Finding { level: '1' | '2' | 'obs'; text: string }
interface Row {
  centreId: string; centreName: string; auditorEmail: string
  audit: { day: string; result: 'standard' | 'non_standard' } | null
  flags: string[]; findings: Finding[]; reviewed: boolean; problem: string
  issued: { ref: string; day: string; by: string; to: string; sharePointUrl: string | null } | null
  changed: boolean
}
type Key = { centreId: string; year: number }
const listFn = httpsCallable<{ year: number }, { rows: Row[] }>(functions, 'oversightList')
const saveFn = httpsCallable<Key & { findings: Finding[] }, unknown>(functions, 'oversightSave')
const previewFn = httpsCallable<Key, { pdf: string }>(functions, 'oversightPreview')
const issueFn = httpsCallable<Key & { confirmed: boolean }, { to: string }>(functions, 'oversightIssue', { timeout: 120000 })
const fileFn = httpsCallable<Key, { url: string }>(functions, 'oversightFileUrl')

const canSend = (r: Row) => !r.problem && (!r.issued || r.changed)

export function OversightPage() {
  const queryClient = useQueryClient()
  const thisYear = Number(londonDay().slice(0, 4))
  // In January to March it's last year's reports that are being sent
  const [year, setYear] = useState(Number(londonDay().slice(5, 7)) <= 3 ? thisYear - 1 : thisYear)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [sending, setSending] = useState('')
  const [results, setResults] = useState<{ ok: boolean; text: string }[]>([])
  const { data, isLoading, error } = useQuery({ queryKey: ['oversight', year], queryFn: async () => (await listFn({ year })).data.rows })
  const ms = useMsConnection()
  const { data: spFolder = DEFAULT_SETTINGS.sharePointFolder } = useQuery({
    queryKey: ['audit-sharepoint-folder'],
    queryFn: async () => ((await getDoc(doc(db, 'config', 'audits'))).data()?.sharePointFolder as string | undefined) || DEFAULT_SETTINGS.sharePointFolder,
  })
  const rows = data ?? []
  const ready = rows.filter(canSend)
  const chosen = ready.filter(r => ticked.has(r.centreId))
  const opened = rows.find(r => r.centreId === openId)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['oversight', year] })

  async function send() {
    if (!confirm(`Email ${chosen.length} Oversight Report${chosen.length === 1 ? '' : 's'} for ${year} now?`)) return
    const out: typeof results = []
    for (const [i, r] of chosen.entries()) {
      setSending(`Sending ${i + 1} of ${chosen.length}…`)
      try {
        const { to } = (await issueFn({ centreId: r.centreId, year, confirmed })).data
        let sp = ''
        if (ms.status !== 'connected') sp = ' Not copied to SharePoint, as you aren’t connected.'
        else {
          try { await copyOversightToSharePoint(r.centreId, r.centreName, year, spFolder); sp = ' Copied to SharePoint.' }
          catch (e) { sp = ` Copying to SharePoint failed (${errorText(e)}).` }
        }
        out.push({ ok: true, text: `${r.centreName}: sent to ${to}.${sp}` })
      } catch (e) {
        out.push({ ok: false, text: `${r.centreName}: not sent. ${errorText(e)}` })
      }
      setResults([...out])
      await new Promise(res => setTimeout(res, 600)) // the email provider allows 2 a second
    }
    setSending('')
    setTicked(new Set())
    setConfirmed(false)
    refresh()
  }

  return (
    <div className="space-y-5">
      <div>
        <Link to="/centre-audits" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" /> Centre Audits</Link>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-2xl font-semibold">Oversight Reports</h1>
          <label className="flex items-center gap-2 text-sm">Year
            <select value={year} disabled={!!sending} onChange={e => { setYear(Number(e.target.value)); setTicked(new Set()); setResults([]) }} className="rounded-md border border-input bg-background px-2 py-1.5">
              {[0, 1, 2].map(n => <option key={n}>{thisYear - n}</option>)}
            </select>
          </label>
        </div>
        <p className="text-sm text-muted-foreground mt-1">Filled in from the centre’s details and its audit. Open a centre to add findings or preview the report.</p>
      </div>
      <SharePointBar ms={ms} signedOutText="Not connected to SharePoint: reports won’t be copied there when they’re sent" />

      {error && <p className="text-sm text-destructive" role="alert">Couldn’t load the reports. {errorText(error)}</p>}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input type="checkbox" aria-label="Select every report that’s ready" disabled={!ready.length || !!sending} checked={!!ready.length && chosen.length === ready.length} onChange={e => setTicked(new Set(e.target.checked ? ready.map(r => r.centreId) : []))} />
                </TableHead>
                <TableHead>Centre</TableHead><TableHead>Audit</TableHead><TableHead>Findings</TableHead><TableHead>Report</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(r => (
                <TableRow key={r.centreId}>
                  <TableCell><input type="checkbox" aria-label={`Select ${r.centreName}`} disabled={!canSend(r) || !!sending} checked={canSend(r) && ticked.has(r.centreId)} onChange={e => { const n = new Set(ticked); if (e.target.checked) n.add(r.centreId); else n.delete(r.centreId); setTicked(n) }} /></TableCell>
                  <TableCell><button type="button" className="font-medium text-left hover:underline" onClick={() => setOpenId(r.centreId)}>{r.centreName}</button></TableCell>
                  <TableCell>{r.audit ? `${r.audit.result === 'standard' ? 'Standard' : 'Non-Standard'}, ${showDay(r.audit.day)}` : '—'}</TableCell>
                  <TableCell>{r.findings.length || (r.audit && (!r.flags.length || r.reviewed) ? 'None' : '—')}</TableCell>
                  <TableCell>
                    {r.issued && <div className="text-teal-800">Sent {showDay(r.issued.day)} ({r.issued.ref}){r.issued.sharePointUrl && <>, <a href={r.issued.sharePointUrl} target="_blank" rel="noreferrer" className="underline">in SharePoint</a></>}</div>}
                    {r.changed && <div className="text-amber-800">Changed since it was sent</div>}
                    {(!r.issued || r.changed) && (r.problem ? <div className="text-amber-800">{r.problem}</div> : <div>Ready to send</div>)}
                  </TableCell>
                </TableRow>
              ))}
              {!rows.length && !error && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">No centres yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
      )}

      {(chosen.length > 0 || sending) && (
        <div className="rounded-md border p-4 space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={!!sending} onChange={e => setConfirmed(e.target.checked)} />
            <span>I’ve checked the Senior Examiner’s assessments and the Candidate Feedback survey for {chosen.length === 1 ? 'this centre' : 'these centres'}, and added anything that needs reporting.</span>
          </label>
          <Button disabled={!confirmed || !!sending} onClick={send}>{sending || `Send ${chosen.length} report${chosen.length === 1 ? '' : 's'}`}</Button>
        </div>
      )}
      {results.length > 0 && <ul role="status" className="text-sm space-y-1">{results.map((r, i) => <li key={i} className={r.ok ? 'text-teal-800' : 'text-destructive'}>{r.text}</li>)}</ul>}

      {opened && <ReportSheet key={opened.centreId} row={opened} year={year} ms={ms} spFolder={spFolder} onSaved={refresh} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function ReportSheet({ row, year, ms, spFolder, onSaved, onClose }: { row: Row; year: number; ms: MsConnection; spFolder: string; onSaved: () => Promise<unknown>; onClose: () => void }) {
  const [findings, setFindings] = useState<Finding[]>(row.findings)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const dirty = JSON.stringify(findings) !== JSON.stringify(row.findings)
  const undecided = row.flags.length > 0 && !row.reviewed
  const change = (i: number, patch: Partial<Finding>) => setFindings(findings.map((f, n) => n === i ? { ...f, ...patch } : f))

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setMessage(null)
    try { const text = await action(); if (text) setMessage({ ok: true, text }) }
    catch (e) { setMessage({ ok: false, text: errorText(e) }) }
    setBusy(false)
  }

  const preview = () => run(async () => {
    const { pdf } = (await previewFn({ centreId: row.centreId, year })).data
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), c => c.charCodeAt(0))], { type: 'application/pdf' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `PREVIEW Oversight Report ${year}.pdf`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    return 'Preview downloaded'
  })

  return (
    <Sheet open onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto p-6">
        <SheetHeader className="p-0"><SheetTitle>{row.centreName}: {year} report</SheetTitle></SheetHeader>
        {message && <p role="status" className={message.ok ? 'text-teal-800' : 'text-destructive'}>{message.text}</p>}
        {row.problem && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950">Can’t be sent yet: {row.problem.charAt(0).toLowerCase() + row.problem.slice(1)}. {/names|code|email/.test(row.problem) && <Link className="underline" to={`/centre-audits?centre=${row.centreId}`}>Add them to the centre’s details</Link>}</p>}

        {row.flags.length > 0 && (
          <section className="space-y-2">
            <h3 className="font-medium">From the audit</h3>
            <ul className="rounded-md border divide-y">
              {row.flags.map((f, i) => (
                <li key={i} className="px-3 py-2 space-y-1">
                  <p>{f}</p>
                  {row.audit && !f.startsWith('The centre uploaded') && <Button size="sm" variant="ghost" className="-ml-2" onClick={() => setFindings([...findings, { level: 'obs', text: f }])}>Add to report</Button>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-3">
          <h3 className="font-medium">Findings and observations</h3>
          {!findings.length && <p className="text-muted-foreground">None. The report will say “There were no findings and no observations.”</p>}
          {findings.map((f, i) => (
            <div key={i} className="space-y-2 rounded-md border p-3">
              <div className="flex justify-between gap-2">
                <select aria-label={`Level of item ${i + 1}`} value={f.level} onChange={e => change(i, { level: e.target.value as Finding['level'] })} className="rounded-md border border-input bg-background px-2 py-1">
                  <option value="1">Level 1 finding</option><option value="2">Level 2 finding</option><option value="obs">Observation</option>
                </select>
                <button type="button" aria-label={`Remove item ${i + 1}`} onClick={() => setFindings(findings.filter((_, n) => n !== i))}><X className="size-4" /></button>
              </div>
              <Textarea rows={3} maxLength={1500} aria-label={`Description of item ${i + 1}`} value={f.text} onChange={e => change(i, { text: e.target.value })} />
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setFindings([...findings, { level: 'obs', text: '' }])}><Plus className="size-4 mr-1" /> Add finding or observation</Button>
        </section>

        <div className="flex gap-2 flex-wrap border-t pt-4">
          <Button disabled={busy || (!dirty && !undecided)} onClick={() => run(async () => { await saveFn({ centreId: row.centreId, year, findings }); await onSaved(); return 'Saved' })}>
            {undecided && !findings.length ? 'Nothing to report from these' : 'Save'}
          </Button>
          <Button variant="outline" disabled={busy || dirty} onClick={preview}>Preview report</Button>
          {row.issued && <Button variant="outline" disabled={busy} onClick={() => run(async () => { window.location.assign((await fileFn({ centreId: row.centreId, year })).data.url); return '' })}>Download sent copy</Button>}
          {row.issued && (
            <Button variant="outline" disabled={busy || ms.status !== 'connected'} title={ms.status === 'connected' ? undefined : 'Connect to SharePoint at the top of the page first'}
              onClick={() => run(async () => { await copyOversightToSharePoint(row.centreId, row.centreName, year, spFolder); await onSaved(); return 'Copied to SharePoint' })}>
              {row.issued.sharePointUrl ? 'Copy to SharePoint again' : 'Save to SharePoint'}
            </Button>
          )}
        </div>
        {row.issued && <p className="text-xs text-muted-foreground">Sent to {row.issued.to} by {row.issued.by}, {showDay(row.issued.day)}. If you change the findings you can send an updated report.</p>}
      </SheetContent>
    </Sheet>
  )
}
