import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { doc, getDoc, updateDoc, deleteField, Timestamp } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { formatTestNumber } from '@/lib/testNumber'
import type { Assignment, AssignmentReview, ReviewFlag, ReviewKey, Test } from '@/types'
import { Button } from '@/components/ui/button'
import { FLAG_META, FLAG_ORDER, REVIEW_KEYS } from '@/features/scoring/reviewFlags'
import { type AnyScore, MIN_OTHER_SCORES, SOURCE_LABEL, SOURCE_MARK, buildReview, isStandardizationAssignment, suggestFeedback, valueOf } from './feedbackReference'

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

  const standardization = isStandardizationAssignment(assignment)
  // Published certification set: its rater can't see it any more, and the
  // released feedback has moved to the admin-only archive (see
  // archivePublishedReview in functions/index.js). Read-only from here.
  const closed = !standardization && assignment.status === 'published'
  const { data: archived } = useQuery({
    queryKey: ['assignment-review-archive', assignment.id],
    queryFn: async () => (await getDoc(doc(db, 'assignment_review_archive', assignment.id))).data()?.review as AssignmentReview | undefined ?? null,
    enabled: closed,
  })
  const { references, suggested } = useMemo(
    () => suggestFeedback(assignment, tests, raterScoreMap, allTestScores, seniorIds),
    [assignment, tests, raterScoreMap, allTestScores, seniorIds],
  )

  // Start from what was released, if anything; otherwise from the suggestions.
  const [draft, setDraft] = useState<Draft>({})
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (touched) return
    setDraft((closed ? archived?.flags : assignment.review?.flags) ?? suggested)
  }, [assignment.review, archived, closed, suggested, touched])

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
    const where = standardization ? 'Standardization page' : 'My Assignments page'
    if (!window.confirm(`${verb} for ${assignment.raterName}?\n\nThey'll see their own scores with these indicators on their ${where}. Reference levels are never shown.`)) return
    setSaving(true)
    setError(null)
    try {
      const review = buildReview(assignment, tests, draft, Timestamp.now())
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

  const released = closed ? archived : assignment.review
  const releasedOn = released?.releasedAt?.toDate().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <section className="rounded-md border p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Feedback for rater</h2>
          <p className="text-sm text-muted-foreground">
            {closed
              ? (released
                ? <>Released {releasedOn}. The set is published, so {assignment.raterName} can no longer see it.</>
                : <>The set is published, so feedback can no longer be released. {assignment.raterName} can't see this set any more.</>)
              : released
              ? <>Released {releasedOn}. {assignment.raterName} can see these indicators on their {standardization ? 'Standardization page.' : 'My Assignments page until the set is published.'}</>
              : <>Not released. Adjust the suggested indicators, then release. {assignment.raterName} sees only their own scores and the indicators — never the reference.</>}
          </p>
        </div>
        {!closed && <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={resetToSuggested} disabled={saving}>Reset to suggested</Button>
          {released && <Button variant="outline" size="sm" onClick={withdraw} disabled={saving}>Withdraw</Button>}
          <Button size="sm" onClick={release} disabled={saving}>
            {saving ? 'Saving…' : released ? 'Update released feedback' : 'Release to rater'}
          </Button>
        </div>}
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
                            {ref && <sup className="ml-0.5">{SOURCE_MARK[ref.source]}</sup>}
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
        {standardization
          ? <>Reference: <sup>A</sup> agreed reference score (set on Standardization Results) · <sup>G</sup> mean of the other raters ({MIN_OTHER_SCORES}+ needed). The rater is told which one was used.</>
          : <>Reference: <sup>B</sup> panel benchmark · <sup>R</sup> Rasch calibration (overall only) · <sup>S</sup> mean of senior raters ({MIN_OTHER_SCORES}+ needed).</>}
        Suggested: under 0.75 band off = in line, under 1.5 = a little, 1.5+ = much too. A ring marks a choice that differs from the suggestion.
      </p>
    </section>
  )
}
