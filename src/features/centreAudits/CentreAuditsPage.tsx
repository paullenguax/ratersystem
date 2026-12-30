import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import { Plus, Upload, Settings } from 'lucide-react'
import { db } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CentreDrawer } from './CentreDrawer'
import { ImportCentresSheet } from './ImportCentresSheet'
import { AuditSettingsSheet } from './AuditSettingsSheet'
import { SharePointBar } from '@/components/SharePointBar'
import { useMsConnection } from '@/lib/useMsConnection'
import { useAuth } from '@/context/AuthContext'
import {
  centreState, daysPast, londonDay, showDay, DEFAULT_SETTINGS, STATE_INFO,
  type AuditCentre, type AuditSettings, type CentreAudit, type CentreState,
} from './types'

async function fetchAll() {
  const [centres, audits, settings] = await Promise.all([
    getDocs(collection(db, 'audit_centres')),
    getDocs(collection(db, 'centre_audits')),
    getDoc(doc(db, 'config', 'audits')),
  ])
  return {
    centres: centres.docs.map(d => ({ id: d.id, ...d.data() }) as AuditCentre),
    audits: audits.docs.map(d => ({ id: d.id, ...d.data() }) as CentreAudit),
    settings: { ...DEFAULT_SETTINGS, ...(settings.data() as Partial<AuditSettings> | undefined) },
  }
}

const GROUPS: { key: string; label: string; states: CentreState[] }[] = [
  { key: 'sign_off', label: 'Awaiting sign-off', states: ['sign_off'] },
  { key: 'chase', label: 'Need a personal reminder', states: ['chase'] },
  { key: 'outstanding', label: 'Outstanding', states: ['chase', 'overdue', 'action', 'returned', 'due', 'incomplete'] },
  { key: 'signed_off', label: 'Signed off', states: ['signed_off'] },
]
const ORDER = Object.keys(STATE_INFO) as CentreState[]

export function CentreAuditsPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['centre-audits'], queryFn: fetchAll })
  const [params, setParams] = useSearchParams()
  const [group, setGroup] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [panel, setPanel] = useState<'import' | 'settings' | null>(null)
  const today = londonDay()
  const openId = params.get('centre')
  const settings = data?.settings ?? DEFAULT_SETTINGS
  const ms = useMsConnection()
  // Audit viewers (people.canViewAudits) see everything and change nothing
  const readOnly = useAuth().role !== 'admin'

  const rows = useMemo(() => {
    if (!data) return []
    const byId = new Map(data.audits.map(a => [a.id, a]))
    return data.centres
      .map(centre => {
        const audit = centre.currentAuditId ? byId.get(centre.currentAuditId) : undefined
        return { centre, audit, state: centreState(centre, audit, data.settings, today) }
      })
      .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
        (a.centre.nextDue || '').localeCompare(b.centre.nextDue || '') || a.centre.name.localeCompare(b.centre.name))
  }, [data, today])

  const states = GROUPS.find(g => g.key === group)?.states
  const q = search.trim().toLowerCase()
  const shown = rows.filter(r => (!states || states.includes(r.state)) &&
    (!q || `${r.centre.name} ${r.centre.auditorName} ${r.centre.auditorEmail}`.toLowerCase().includes(q)))
  const selected = rows.find(r => r.centre.id === openId)
  const open = (id: string | null) => setParams(id ? { centre: id } : {}, { replace: true })

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">Centre Audits</h1>
          <p className="text-sm text-muted-foreground mt-1">Local Auditor audits, initial and annual: requested, received and signed off.{readOnly && ' You can look, but not change anything.'}</p>
        </div>
        {!readOnly && <div className="flex gap-2 flex-wrap">
          <Button variant="outline" render={<Link to="/centre-audits/oversight" />} nativeButton={false}>Oversight Reports</Button>
          <Button variant="outline" onClick={() => setPanel('settings')}><Settings className="size-4 mr-1.5" /> Settings</Button>
          <Button variant="outline" onClick={() => setPanel('import')}><Upload className="size-4 mr-1.5" /> Add several</Button>
          <Button onClick={() => open('new')}><Plus className="size-4 mr-1.5" /> Add centre</Button>
        </div>}
      </div>

      {data && !readOnly && !settings.remindersOn && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950" role="status">
          <span><strong>Automatic reminders are off.</strong> Nothing is emailed to centres unless you send it yourself.</span>
          <Button size="sm" variant="outline" className="bg-white" onClick={() => setPanel('settings')}>Check and turn on</Button>
        </div>
      )}
      {!readOnly && <SharePointBar ms={ms} signedOutText="Not connected to SharePoint: audits won’t be copied there when you sign them off" />}
      {error && <p className="text-sm text-destructive" role="alert">Couldn’t load the audits. Refresh the page to try again.</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {GROUPS.map(g => {
          const n = rows.filter(r => g.states.includes(r.state)).length
          return (
            <button
              key={g.key} type="button" aria-pressed={group === g.key}
              onClick={() => setGroup(group === g.key ? null : g.key)}
              className={`rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 ${group === g.key ? 'border-primary bg-muted/50' : ''}`}
            >
              <span className="block text-2xl font-semibold tabular-nums">{data ? n : '–'}</span>
              <span className="text-sm text-muted-foreground">{g.label}</span>
            </button>
          )
        })}
      </div>

      <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search centre or auditor" aria-label="Search centre or auditor" className="max-w-sm" />

      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
          {rows.length ? 'No centres match.' : 'No centres yet. Use “Add several” to paste your list from a spreadsheet.'}
        </p>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Centre</TableHead><TableHead>Local Auditor</TableHead><TableHead>Status</TableHead>
                <TableHead>Due</TableHead><TableHead>Last emailed</TableHead><TableHead>Last signed off</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ centre, audit, state }) => {
                const late = centre.nextDue ? daysPast(centre.nextDue, today) : 0
                return (
                  <TableRow key={centre.id} className="cursor-pointer" onClick={() => open(centre.id)}>
                    <TableCell><button type="button" className="font-medium text-left hover:underline">{centre.name}</button></TableCell>
                    <TableCell>
                      <div>{centre.auditorName || '—'}</div>
                      <div className="text-xs text-muted-foreground">{centre.auditorEmail || 'No email'}</div>
                    </TableCell>
                    <TableCell>
                      <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs ${STATE_INFO[state].className}`}>{STATE_INFO[state].label}</span>
                      {(audit ? audit.kind === 'initial' : centre.initialAudit) && <div className="text-xs text-[#00528C] mt-0.5">Initial audit</div>}
                      {centre.remindersPaused && <div className="text-xs text-muted-foreground mt-0.5">Reminders paused</div>}
                      {audit?.lastEmailError && <div className="text-xs text-destructive mt-0.5">Email failed</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {showDay(centre.nextDue)}
                      {(state === 'chase' || state === 'overdue') && late > 0 && audit?.result !== 'non_standard' && <div className="text-xs text-destructive">{late} day{late === 1 ? '' : 's'} late</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{showDay(audit?.lastEmailedDay)}</TableCell>
                    <TableCell className="whitespace-nowrap">{showDay(centre.lastSignedOffDay)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {data && (selected || (openId === 'new' && !readOnly)) && (
        <CentreDrawer
          key={openId} centre={selected?.centre} audit={selected?.audit}
          past={data.audits.filter(a => a.centreId === openId && a.status === 'signed_off').sort((a, b) => b.dueDate.localeCompare(a.dueDate))}
          ms={ms} spFolder={settings.sharePointFolder} readOnly={readOnly}
          onClose={() => open(null)}
        />
      )}
      {data && panel === 'import' && <ImportCentresSheet existing={data.centres.map(c => c.name)} onClose={() => setPanel(null)} />}
      {data && panel === 'settings' && <AuditSettingsSheet settings={settings} onClose={() => setPanel(null)} />}
    </div>
  )
}
