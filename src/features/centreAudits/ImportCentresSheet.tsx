import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { parseCentres } from './parseCentres'
import { errorText, showDay } from './types'

export function ImportCentresSheet({ existing, onClose }: { existing: string[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = parseCentres(text, existing)
  const ready = rows.filter(r => !r.problem)

  async function add() {
    setBusy(true)
    setError('')
    try {
      for (let i = 0; i < ready.length; i += 400) {
        const batch = writeBatch(db)
        for (const { name, auditorName, auditorEmail, nextDue } of ready.slice(i, i + 400)) {
          batch.set(doc(collection(db, 'audit_centres')), {
            name, auditorName, auditorEmail, nextDue, ccEmail: '', notes: '', active: true, remindersPaused: false,
            currentAuditId: null, createdAt: serverTimestamp(),
          })
        }
        await batch.commit()
      }
      await queryClient.invalidateQueries({ queryKey: ['centre-audits'] })
      onClose()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <Sheet open onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto p-6">
        <SheetHeader className="p-0"><SheetTitle>Add several centres</SheetTitle></SheetHeader>
        <p className="text-muted-foreground">Copy four columns from a spreadsheet, in this order: centre, Local Auditor, email, audit due date (day/month/year). Leave out the heading row.</p>
        <Textarea rows={8} value={text} onChange={e => setText(e.target.value)} className="font-mono text-xs" aria-label="Centres to add" placeholder={'Example Aviation Academy, Sam Example, sam@example.com, 31/03/2027'} />
        {rows.length > 0 && (
          <ul className="rounded-md border divide-y">
            {rows.map((r, i) => (
              <li key={i} className="px-3 py-2">
                <div className="font-medium">{r.name || '(no name)'}</div>
                <div className={r.problem ? 'text-amber-800' : 'text-muted-foreground'}>{r.problem ? `Won’t be added: ${r.problem.toLowerCase()}` : `${r.auditorName || 'No auditor name'} · ${r.auditorEmail} · due ${showDay(r.nextDue)}`}</div>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="text-destructive" role="alert">{error}</p>}
        <div><Button onClick={add} disabled={busy || !ready.length}>{busy ? 'Adding…' : `Add ${ready.length} centre${ready.length === 1 ? '' : 's'}`}</Button></div>
      </SheetContent>
    </Sheet>
  )
}
