import { useEffect, useState, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, getDocs, query, where, writeBatch, doc, updateDoc } from 'firebase/firestore'
import {
  useReactTable, getCoreRowModel, getSortedRowModel,
  flexRender, type ColumnDef, type SortingState,
} from '@tanstack/react-table'
import { Plus, ChevronUp, ChevronDown, ChevronsUpDown } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '@/lib/firebase'
import type { Assignment, Person } from '@/types'
import { useAuth } from '@/context/AuthContext'
import { AssignmentDrawer } from './AssignmentDrawer'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { CategoryBadge } from '@/components/CategoryBadge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { archiveReview, needsArchiving } from '@/lib/reviewArchive'
import { assignmentStatusLabel, assignmentStatusOrder, assignmentStatusVariant } from '@/lib/assignmentStatus'

async function fetchAssignments(): Promise<Assignment[]> {
  const snap = await getDocs(collection(db, 'assignments'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as Assignment)
}

async function fetchPeople(): Promise<Person[]> {
  const snap = await getDocs(collection(db, 'people'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as Person)
}

export function AssignmentsPage() {
  const { role } = useAuth()
  const navigate = useNavigate()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [selected, setSelected] = useState<Assignment | undefined>()
  const [publishing, setPublishing] = useState<string | null>(null)
  const [issuingResit, setIssuingResit] = useState<string | null>(null)
  const [hidePublished, setHidePublished] = useState(true)
  const [seniorOnly, setSeniorOnly] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'rater_course' | 'standardization'>('all')
  const [sorting, setSorting] = useState<SortingState>([])
  const queryClient = useQueryClient()

  const { data: assignments = [], isLoading } = useQuery({ queryKey: ['assignments'], queryFn: fetchAssignments })
  const { data: people = [] } = useQuery({ queryKey: ['people'], queryFn: fetchPeople })

  const personRole = useMemo(() => {
    const map = new Map<string, Person['role']>()
    people.forEach(p => map.set(p.id, p.role))
    return map
  }, [people])

  function openAdd() { setSelected(undefined); setDrawerOpen(true) }
  function openEdit(a: Assignment) { setSelected(a); setDrawerOpen(true) }

  // Fresh self-serve set for someone who has already completed one — the
  // rater's own link won't issue a second (see requestSelfAssignment).
  async function issueResit(a: Assignment) {
    if (!window.confirm(`Issue ${a.raterName} another set of 4 tests for "${a.sessionName}"?\n\nThey'll get recordings they haven't rated before, and their self-serve link will open the new set.`)) return
    setIssuingResit(a.id)
    try {
      await httpsCallable<{ assignmentId: string }, { assignmentId: string }>(functions, 'issueSelfServeResit')({ assignmentId: a.id })
      queryClient.invalidateQueries({ queryKey: ['assignments'] })
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Could not issue another set')
    } finally {
      setIssuingResit(null)
    }
  }

  // Sets published before feedback was archived on publishing still carry it
  // where their rater can read it: move it now. Admins only (the rules).
  const toArchive = role === 'admin' ? assignments.filter(needsArchiving).map(a => a.id).join() : ''
  useEffect(() => {
    if (!toArchive) return
    const ids = new Set(toArchive.split(','))
    Promise.all(assignments.filter(a => ids.has(a.id)).map(archiveReview))
      .then(() => queryClient.invalidateQueries({ queryKey: ['assignments'] }))
      .catch(err => console.error('AssignmentsPage: could not archive published feedback', err))
  }, [toArchive]) // eslint-disable-line react-hooks/exhaustive-deps

  async function publishAssignment(a: Assignment) {
    if (!window.confirm(`Publish ${a.raterName}'s scores from "${a.sessionName}"?\n\nThis will add all their scores to the main pool. This cannot be undone.`)) return
    setPublishing(a.id)
    try {
      const snap = await getDocs(query(collection(db, 'scores'), where('assignmentId', '==', a.id)))
      for (let i = 0; i < snap.docs.length; i += 499) {
        const batch = writeBatch(db)
        snap.docs.slice(i, i + 499).forEach(d => batch.update(d.ref, { published: true }))
        await batch.commit()
      }
      await updateDoc(doc(db, 'assignments', a.id), { status: 'published' })
      // Straight away, rather than waiting for the server trigger
      if (a.review) await archiveReview({ ...a, status: 'published' })
      queryClient.invalidateQueries({ queryKey: ['assignments'] })
      queryClient.invalidateQueries({ queryKey: ['scores'] })
    } finally {
      setPublishing(null)
    }
  }

  const filtered = useMemo(() => {
    return assignments.filter(a => {
      if (hidePublished && a.status === 'published') return false
      if (seniorOnly && !(['senior_rater', 'admin'] as Person['role'][]).includes(personRole.get(a.raterId)!)) return false
      if (categoryFilter !== 'all' && (a.category ?? 'rater_course') !== categoryFilter) return false
      return true
    })
  }, [assignments, hidePublished, seniorOnly, categoryFilter, personRole])

  const columns: ColumnDef<Assignment>[] = [
    {
      id: 'sessionName',
      accessorKey: 'sessionName',
      header: 'Event',
      cell: ({ row, getValue }) => (
        <span className="text-muted-foreground text-sm flex items-center gap-1.5">
          {getValue() as string}
          <CategoryBadge category={row.original.category} />
        </span>
      ),
    },
    {
      id: 'raterName',
      accessorKey: 'raterName',
      header: 'Rater',
      cell: ({ row }) => {
        const role = personRole.get(row.original.raterId)
        return (
          <span className="font-medium">
            {row.original.raterName}
            {(role === 'senior_rater' || role === 'admin') && (
              <span className="ml-1.5 text-[10px] text-muted-foreground font-normal">SR</span>
            )}
            {row.original.source === 'self_serve' && (
              <span className="ml-1.5 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1 py-0.5 font-normal">
                self-serve
              </span>
            )}
          </span>
        )
      },
    },
    {
      id: 'testCount',
      accessorFn: (a: Assignment) => a.testDocIds.length,
      header: 'Tests',
      sortingFn: 'alphanumeric',
      cell: ({ getValue }) => <span className="text-sm">{getValue() as number}</span>,
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: 'Status',
      sortingFn: (a, b) => assignmentStatusOrder(a.original) - assignmentStatusOrder(b.original),
      cell: ({ row }) => <Badge variant={assignmentStatusVariant(row.original)}>{assignmentStatusLabel(row.original)}</Badge>,
    },
    {
      id: 'notes',
      accessorKey: 'notes',
      header: 'Notes',
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="text-muted-foreground text-sm truncate max-w-xs block">{getValue() as string}</span>
      ),
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      cell: ({ row }) => {
        const a = row.original
        return (
          <div className="flex items-center gap-2 justify-end">
            {a.status !== 'published' && (a.category ?? 'rater_course') === 'rater_course' && (
              <Button
                variant="outline"
                size="sm"
                disabled={publishing === a.id}
                onClick={() => publishAssignment(a)}
              >
                {publishing === a.id ? 'Publishing…' : 'Publish'}
              </Button>
            )}
            {role === 'admin' && a.source === 'self_serve' && (a.confirmedAt || a.status === 'published') && (
              <Button variant="ghost" size="sm" disabled={issuingResit === a.id} onClick={() => issueResit(a)}>
                {issuingResit === a.id ? 'Issuing…' : 'Issue another set'}
              </Button>
            )}
            {role === 'admin' && (
              <Button variant="ghost" size="sm" onClick={() => navigate(`/assignments/${a.id}`)}>View</Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => openEdit(a)}>Edit</Button>
          </div>
        )
      },
    },
  ]

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const publishedCount = assignments.filter(a => a.status === 'published').length

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Assignments</h1>
        <div className="flex gap-2">
          {role === 'admin' && (
            <Button variant="outline" onClick={() => navigate('/assignments/quick-entry')}>
              Quick entry
            </Button>
          )}
          <Button onClick={openAdd}>
            <Plus className="size-4 mr-2" /> New assignment
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4 flex-wrap">
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={hidePublished}
            onChange={e => setHidePublished(e.target.checked)}
            className="rounded"
          />
          Hide published
          {publishedCount > 0 && (
            <span className="text-muted-foreground">({publishedCount})</span>
          )}
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={seniorOnly}
            onChange={e => setSeniorOnly(e.target.checked)}
            className="rounded"
          />
          Senior raters only
        </label>
        <Select value={categoryFilter} onValueChange={v => setCategoryFilter(v as typeof categoryFilter)}>
          <SelectTrigger className="w-40"><SelectValue placeholder="All types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="rater_course">Certification</SelectItem>
            <SelectItem value="standardization">Standardization</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground ml-auto">
          {filtered.length} of {assignments.length} assignments
        </span>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No assignments yet.</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">No assignments match the current filters.</p>
      ) : (
        <div className="rounded-md border">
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
                      >
                        <div className="flex items-center gap-1">
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {canSort && (
                            sorted === 'asc'  ? <ChevronUp className="size-3" />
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
              {table.getRowModel().rows.map(row => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map(cell => (
                    <TableCell key={cell.id} className="last:text-right">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AssignmentDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} assignment={selected} />
    </div>
  )
}
