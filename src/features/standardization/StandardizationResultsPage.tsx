import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { collection, getDocs, query, where } from 'firebase/firestore'
import {
  useReactTable, getCoreRowModel, getSortedRowModel, getFilteredRowModel,
  flexRender, type ColumnDef, type SortingState,
} from '@tanstack/react-table'
import { ChevronUp, ChevronDown, ChevronsUpDown, Play, Square, Download } from 'lucide-react'
import { db } from '@/lib/firebase'
import { formatTestNumber } from '@/lib/testNumber'
import type { Assignment, StandardizationScore, Test } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const DIMS: { key: keyof StandardizationScore; abbr: string; label: string }[] = [
  { key: 'pronunciation',  abbr: 'PRO', label: 'Pronunciation' },
  { key: 'structure',      abbr: 'STR', label: 'Structure' },
  { key: 'vocabulary',     abbr: 'VOC', label: 'Vocabulary' },
  { key: 'fluency',        abbr: 'FLU', label: 'Fluency' },
  { key: 'comprehension',  abbr: 'COM', label: 'Comprehension' },
  { key: 'interactions',   abbr: 'INT', label: 'Interactions' },
]

function exportCsv(scores: StandardizationScore[], confirmedIds: Set<string>) {
  const header = ['Event', 'Rater', 'Test', 'Candidate', 'Pronunciation', 'Structure', 'Vocabulary', 'Fluency', 'Comprehension', 'Interactions', 'Overall', 'Comments', 'Submitted', 'Confirmed']
  const rows = scores.map(s => [
    s.sessionName,
    s.raterName,
    s.testNumber != null ? formatTestNumber(s.testNumber, 'standardization') : '',
    s.candidateName,
    s.pronunciation, s.structure, s.vocabulary,
    s.fluency, s.comprehension, s.interactions,
    s.overallLevel,
    s.comments ?? '',
    s.createdAt ? new Date((s.createdAt as unknown as { seconds: number }).seconds * 1000).toISOString() : '',
    confirmedIds.has(s.assignmentId) ? 'Yes' : 'No',
  ])
  const csv = [header, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `standardization-results-${new Date().toISOString().split('T')[0]}.csv`
  a.click()
}

function levelColour(n: number) {
  if (n >= 5) return 'text-green-700'
  if (n === 4) return 'text-blue-700'
  if (n === 3) return 'text-amber-700'
  return 'text-red-700'
}

async function fetchStandardizationScores(): Promise<StandardizationScore[]> {
  const snap = await getDocs(collection(db, 'standardization_scores'))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as StandardizationScore)
    .sort((a, b) => ((b.createdAt as any)?.seconds ?? 0) - ((a.createdAt as any)?.seconds ?? 0))
}

// Scores are saved per test as the rater goes, so they exist before the rater
// confirms — and stay editable until then. Confirmation lives on the
// assignment (confirmedAt), so we need these to tell locked from provisional.
async function fetchStandardizationAssignments(): Promise<Assignment[]> {
  const snap = await getDocs(query(collection(db, 'assignments'), where('category', '==', 'standardization')))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as Assignment)
}

async function fetchTests(): Promise<Test[]> {
  const snap = await getDocs(collection(db, 'test_bank'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as Test)
}

export function StandardizationResultsPage() {
  const [search, setSearch] = useState('')
  const [sorting, setSorting] = useState<SortingState>([])
  const [playingUrl, setPlayingUrl] = useState<string | null>(null)

  const { data: scores = [], isLoading } = useQuery({
    queryKey: ['standardization-scores'],
    queryFn: fetchStandardizationScores,
  })

  const { data: tests = [] } = useQuery({ queryKey: ['tests'], queryFn: fetchTests })
  const { data: assignments = [] } = useQuery({
    queryKey: ['standardization-assignments'],
    queryFn: fetchStandardizationAssignments,
  })

  const confirmedIds = useMemo(
    () => new Set(assignments.filter(a => a.confirmedAt).map(a => a.id)),
    [assignments]
  )

  // Per-rater progress, for chasing people who haven't finished or confirmed
  const progress = useMemo(() => {
    const scoredByAssignment = new Map<string, number>()
    scores.forEach(s => scoredByAssignment.set(s.assignmentId, (scoredByAssignment.get(s.assignmentId) ?? 0) + 1))
    const confirmed: Assignment[] = []
    const awaitingConfirm: Assignment[] = []
    const inProgress: Assignment[] = []
    const notStarted: Assignment[] = []
    assignments.forEach(a => {
      const n = scoredByAssignment.get(a.id) ?? 0
      if (a.confirmedAt) confirmed.push(a)
      else if (n >= a.testDocIds.length && n > 0) awaitingConfirm.push(a)
      else if (n > 0) inProgress.push(a)
      else notStarted.push(a)
    })
    const byName = (x: Assignment, y: Assignment) => x.raterName.localeCompare(y.raterName)
    return {
      confirmed,
      awaitingConfirm: awaitingConfirm.sort(byName),
      inProgress: inProgress.sort(byName),
      notStarted: notStarted.sort(byName),
    }
  }, [assignments, scores])
  const recordingUrlByTestId = useMemo(
    () => new Map(tests.map(t => [t.id, t.recordingUrl])),
    [tests]
  )

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    if (!q) return scores
    return scores.filter(s =>
      s.raterName.toLowerCase().includes(q) ||
      s.candidateName.toLowerCase().includes(q) ||
      s.sessionName.toLowerCase().includes(q)
    )
  }, [scores, search])

  const columns: ColumnDef<StandardizationScore>[] = [
    {
      id: 'audio',
      header: '',
      enableSorting: false,
      cell: ({ row }) => {
        const url = recordingUrlByTestId.get(row.original.testDocId)
        if (!url) return null
        const isPlaying = playingUrl === url
        return (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPlayingUrl(isPlaying ? null : url)}
          >
            {isPlaying ? <Square className="size-4" /> : <Play className="size-4" />}
          </Button>
        )
      },
    },
    {
      id: 'sessionName',
      accessorKey: 'sessionName',
      header: 'Event',
      cell: ({ getValue }) => <span className="text-muted-foreground text-sm">{getValue() as string}</span>,
    },
    {
      id: 'raterName',
      accessorKey: 'raterName',
      header: 'Rater',
      cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span>,
    },
    {
      id: 'testNumber',
      accessorKey: 'testNumber',
      header: 'Test',
      sortingFn: 'alphanumeric',
      cell: ({ row }) => (
        <span className="text-muted-foreground text-sm">
          {row.original.testNumber
            ? <span className="font-mono text-xs mr-1">{formatTestNumber(row.original.testNumber, 'standardization')}</span>
            : null}
          {row.original.candidateName}
        </span>
      ),
    },
    ...DIMS.map(d => ({
      id: d.key,
      accessorKey: d.key,
      header: d.abbr,
      meta: { label: d.label },
      cell: ({ getValue }: { getValue: () => unknown }) => (
        <span className={`font-mono ${levelColour(getValue() as number)}`}>
          {getValue() as number}
        </span>
      ),
    } as ColumnDef<StandardizationScore>)),
    {
      id: 'overallLevel',
      accessorKey: 'overallLevel',
      header: 'OVL',
      cell: ({ getValue }) => (
        <span className={`font-mono font-bold ${levelColour(getValue() as number)}`}>
          {getValue() as number}
        </span>
      ),
    },
    {
      id: 'comments',
      accessorKey: 'comments',
      header: 'Comments',
      enableSorting: false,
      cell: ({ getValue }) => {
        const text = (getValue() as string) ?? ''
        return (
          <span className="text-muted-foreground text-sm truncate max-w-xs block" title={text}>
            {text}
          </span>
        )
      },
    },
    {
      id: 'confirmed',
      accessorFn: row => (confirmedIds.has(row.assignmentId) ? 1 : 0),
      header: 'Status',
      cell: ({ row }) => confirmedIds.has(row.original.assignmentId)
        ? <span className="text-xs text-green-700">Confirmed</span>
        : <span className="text-xs text-amber-700" title="Saved but not confirmed — the rater can still change it">Not confirmed</span>,
    },
  ]

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Standardization Results</h1>
        <Button variant="outline" size="sm" onClick={() => exportCsv(filtered, confirmedIds)} disabled={filtered.length === 0}>
          <Download className="size-4 mr-2" /> Export CSV
        </Button>
      </div>

      {assignments.length > 0 && (
        <div className="rounded-md border p-3 text-sm space-y-2">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span><span className="font-semibold text-green-700">{progress.confirmed.length}</span> confirmed</span>
            <span><span className="font-semibold text-amber-700">{progress.awaitingConfirm.length}</span> scored, not confirmed</span>
            <span><span className="font-semibold">{progress.inProgress.length}</span> in progress</span>
            <span><span className="font-semibold text-muted-foreground">{progress.notStarted.length}</span> not started</span>
            <span className="text-muted-foreground ml-auto">{assignments.length} assigned</span>
          </div>
          {([
            ['Scored, not confirmed', progress.awaitingConfirm],
            ['In progress', progress.inProgress],
            ['Not started', progress.notStarted],
          ] as const).filter(([, list]) => list.length > 0).map(([label, list]) => (
            <details key={label}>
              <summary className="cursor-pointer text-muted-foreground">{label} ({list.length})</summary>
              <p className="mt-1 pl-4 text-muted-foreground">
                {list.map(a => `${a.raterName} (${a.sessionName})`).join(', ')}
              </p>
            </details>
          ))}
        </div>
      )}

      {playingUrl && (
        <audio controls autoPlay src={playingUrl} className="w-full" onEnded={() => setPlayingUrl(null)} />
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <Input
          placeholder="Search rater, candidate, event…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="max-w-sm"
        />
        <span className="text-xs text-muted-foreground ml-auto">
          {filtered.length} of {scores.length} results
        </span>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : scores.length === 0 ? (
        <p className="text-sm text-muted-foreground">No standardization results recorded yet.</p>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map(hg => (
                <TableRow key={hg.id}>
                  {hg.headers.map(h => {
                    const canSort = h.column.getCanSort()
                    const sorted = h.column.getIsSorted()
                    return (
                      <TableHead
                        key={h.id}
                        onClick={canSort ? h.column.getToggleSortingHandler() : undefined}
                        className={canSort ? 'cursor-pointer select-none' : ''}
                        title={(h.column.columnDef.meta as any)?.label}
                      >
                        <div className="flex items-center gap-1">
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {canSort && (
                            sorted === 'asc' ? <ChevronUp className="size-3" />
                            : sorted === 'desc' ? <ChevronDown className="size-3" />
                            : <ChevronsUpDown className="size-3 opacity-40" />
                          )}
                        </div>
                      </TableHead>
                    )
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="text-center text-muted-foreground py-8">
                    No results match your search.
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map(row => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map(cell => (
                      <TableCell key={cell.id} className="text-center first:text-left last:text-left [&:nth-child(-n+4)]:text-left">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
