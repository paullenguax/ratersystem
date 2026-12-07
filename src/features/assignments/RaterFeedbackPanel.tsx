import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { doc, updateDoc, deleteField, Timestamp } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { formatTestNumber } from '@/lib/testNumber'
import type { Assignment, AssignmentReview, ReviewFlag, ReviewKey, Score, StandardizationScore, Test } from '@/types'
import { Button } from '@/components/ui/button'
import { FLAG_META, FLAG_ORDER, REVIEW_KEYS, suggestFlag } from '@/features/scoring/reviewFlags'

type AnyScore = Score | StandardizationScore
type Source = 'benchmark' | 'calibrated' | 'senior'
type Reference = { value: number; source: Source; n?: number }

const SOURCE_LABEL: Record<Source, string> = {
  benchmark: 'panel benchmark',
  calibrated: 'Rasch calibration',
  senior: 'senior-rater mean',
}

// Fewer senior scores than this is too thin to call a rater "out of line"
const MIN_SENIOR_SCORES = 3

function mean(vals: number[]) {
  return vals.reduce((a, b) => a + b, 0) / vals.length
}

function valueOf(s: AnyScore, key: ReviewKey): number {
  return key === 'overall' ? s.overallLevel : (s[key] as number)
}

// Best available reference per criterion. Panel benchmark wins everywhere it
// exists; for the overall level the Rasch calibration comes next (it already
// adjusts for rater severity); otherwise the mean of senior raters' scores,
// excluding this rater's own, if there are enough of them.
function referenceFor(test: Test, key: ReviewKey, seniorScores: AnyScore[]): Reference | null {
  if (test.benchmark) return { value: test.benchmark[key], source: 'benchmark' }
  if (key === 'overall' && test.calibratedLevel != null) return { value: test.calibratedLevel, source: 'calibrated' }
  if (seniorScores.length >= MIN_SENIOR_SCORES) {
    return { value: mean(seniorScores.map(s => valueOf(s, key))), source: 'senior', n: seniorScores.length }
  }
  return null
}

type Draft = Record<string, Partial<Record<ReviewKey, ReviewFlag>>>

export function RaterFeedbackPanel({
  assignment, tests, raterScoreMap, allTestScores, seniorIds,
}: {
  assignment: Assignment
  tests: Test[]
  raterScoreMap: Map<string, AnyScore>
  allTestScores: AnyScore[]
  seniorIds: Set<string>
}) {
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const references = useMemo(() => {
    const m = new Map<string, Partial<Record<ReviewKey, Reference>>>()
    for (const test of tests) {
      const seniors = allTestScores.filter(s =>
        s.testDocId === test.id && seniorIds.has(s.raterId) && s.assignmentId !== assignment.id)
      const refs: Partial<Record<ReviewKey, Reference>> = {}
      for (const { key } of REVIEW_KEYS) {
        const r = referenceFor(test, key, seniors)
        if (r) refs[key] = r
      }
      m.set(test.id, refs)
    }
    return m
  }, [tests, allTestScores, seniorIds, assignment.id])

  const suggested = useMemo(() => {
    const d: Draft = {}
    for (const test of tests) {
      const rs = raterScoreMap.get(test.id)
      if (!rs) continue
      const refs = references.get(test.id) ?? {}
      d[test.id] = {}
      for (const { key } of REVIEW_KEYS) {
        const r = refs[key]
        if (r) d[test.id][key] = suggestFlag(valueOf(rs, key), r.value)
      }
    }
    return d
  }, [tests, raterScoreMap, references])

  // Start from what was released, if anything; otherwise from the suggestions.
  const [draft, setDraft] = useState<Draft>({})
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (touched) return
    setDraft(assignment.review?.flags ?? suggested)
  }, [assignment.review, suggested, touched])

  function setFlag(testId: string, key: ReviewKey, value: ReviewFlag | '') {
    setTouched(true)
    setDraft(prev => {
      const row = { ...(prev[testId] ?? {}) }
      if (value) row[key] = value
      else delete row[key]
      return { ...prev, [testId]: row }
    })
  }

  function resetToSuggested() {
    setTouched(true)
    setDraft(suggested)
  }

  async function release() {
    const verb = assignment.review ? 'Update the feedback' : 'Release this feedback'
    if (!window.confirm(`${verb} for ${assignment.raterName}?\n\nThey'll see their own scores with these indicators on their My Assignments page. Reference levels are never shown.`)) return
    setSaving(true)
    setError(null)
    try {
      // Only tests still on the assignment, and only flags actually set
      const flags: Draft = {}
      for (const t of tests) {
        const row = draft[t.id]
        if (row && Object.keys(row).length) flags[t.id] = row
      }
      const review: AssignmentReview = { releasedAt: Timestamp.now(), flags }
      await updateDoc(doc(db, 'assignments', assignment.id), { review })
      setTouched(false)
      queryClient.invalidateQueries({ queryKey: ['assignment', assignment.id] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  async function withdraw() {
    if (!window.confirm(`Withdraw the feedback from ${assignment.raterName}? They'll no longer see the review.`)) return
    setSaving(true)
    setError(null)
    try {
      await updateDoc(doc(db, 'assignments', assignment.id), { review: deleteField() })
      setTouched(false)
      queryClient.invalidateQueries({ queryKey: ['assignment', assignment.id] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw')
    } finally {
      setSaving(false)
    }
  }

  const scoredTests = tests.filter(t => raterScoreMap.has(t.id))
  if (!scoredTests.length) return null

  const released = assignment.review
  const releasedOn = released?.releasedAt?.toDate().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <section className="rounded-md border p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Feedback for rater</h2>
          <p className="text-sm text-muted-foreground">
            {released
              ? <>Released {releasedOn}. {assignment.raterName} can see these indicators on their My Assignments page.</>
              : <>Not released. Adjust the suggested indicators, then release. {assignment.raterName} sees only their own scores and the indicators — never the reference.</>}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={resetToSuggested} disabled={saving}>Reset to suggested</Button>
          {released && <Button variant="outline" size="sm" onClick={withdraw} disabled={saving}>Withdraw</Button>}
          <Button size="sm" onClick={release} disabled={saving}>
            {saving ? 'Saving…' : released ? 'Update released feedback' : 'Release to rater'}
          </Button>
        </div>
      </div>
      {touched && released && (
        <p className="text-xs text-amber-800">You have unreleased changes.</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="text-left px-2 py-2 font-medium">Candidate</th>
              {REVIEW_KEYS.map(k => (
                <th key={k.key} className="px-1 py-2 font-medium text-center" title={k.label}>{k.abbr}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scoredTests.map(test => {
              const rs = raterScoreMap.get(test.id)!
              const refs = references.get(test.id) ?? {}
              return (
                <tr key={test.id} className="border-b align-top">
                  <td className="px-2 py-2">
                    <span className="font-mono text-xs text-muted-foreground mr-1.5">{formatTestNumber(test.testId, test.category)}</span>
                    <span className="font-medium">{test.candidateName}</span>
                  </td>
                  {REVIEW_KEYS.map(({ key, label }) => {
                    const ref = refs[key]
                    const flag = draft[test.id]?.[key] ?? ''
                    const sugg = suggested[test.id]?.[key]
                    return (
                      <td key={key} className="px-1 py-2 text-center">
                        <div className="text-xs">
                          <span className="font-semibold">{valueOf(rs, key)}</span>
                          <span className="text-muted-foreground"> vs </span>
                          <span
                            className="text-muted-foreground"
                            title={ref ? `${SOURCE_LABEL[ref.source]}${ref.n ? ` (${ref.n} raters)` : ''}` : 'No reference available'}
                          >
                            {ref ? (ref.value % 1 === 0 ? ref.value : ref.value.toFixed(1)) : '—'}
                            {ref && <sup className="ml-0.5">{ref.source === 'benchmark' ? 'B' : ref.source === 'calibrated' ? 'R' : 'S'}</sup>}
                          </span>
                        </div>
                        <select
                          aria-label={`${test.candidateName} ${label} indicator`}
                          value={flag}
                          onChange={e => setFlag(test.id, key, e.target.value as ReviewFlag | '')}
                          className={`mt-1 w-full min-w-[6.5rem] rounded border px-1 py-0.5 text-xs ${flag ? FLAG_META[flag].className : 'border-input text-muted-foreground'} ${sugg && flag !== sugg ? 'ring-1 ring-primary' : ''}`}
                        >
                          <option value="">Don't show</option>
                          {FLAG_ORDER.map(f => (
                            <option key={f} value={f}>{FLAG_META[f].label}{f === sugg ? ' (suggested)' : ''}</option>
                          ))}
                        </select>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Reference: <sup>B</sup> panel benchmark · <sup>R</sup> Rasch calibration (overall only) · <sup>S</sup> mean of senior raters ({MIN_SENIOR_SCORES}+ needed).
        Suggested: under 0.75 band off = in line, under 1.5 = a little, 1.5+ = much too. A ring marks a choice that differs from the suggestion.
      </p>
    </section>
  )
}
