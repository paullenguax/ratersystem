import type { Assignment, AssignmentReview, ReviewFlag, ReviewKey, Score, StandardizationScore, Test } from '@/types'
import { REVIEW_KEYS, suggestFlag } from '@/features/scoring/reviewFlags'

// What a rater's score is compared against when suggesting feedback flags.
// Shared by the per-rater panel (RaterFeedbackPanel) and Standardization
// Results' bulk release, so both suggest exactly the same flags.

export type AnyScore = Score | StandardizationScore
export type Source = 'benchmark' | 'calibrated' | 'senior' | 'reference' | 'group'
export type Reference = { value: number; source: Source; n?: number }
export type Flags = Record<string, Partial<Record<ReviewKey, ReviewFlag>>>

export const SOURCE_LABEL: Record<Source, string> = {
  benchmark: 'panel benchmark',
  calibrated: 'Rasch calibration',
  senior: 'senior-rater mean',
  reference: 'agreed reference score',
  group: 'mean of the other raters',
}

export const SOURCE_MARK: Record<Source, string> = {
  benchmark: 'B', calibrated: 'R', senior: 'S', reference: 'A', group: 'G',
}

// Fewer other scores than this is too thin to call a rater "out of line"
export const MIN_OTHER_SCORES = 3

export function isStandardizationAssignment(a: Assignment) {
  return (a.category ?? 'rater_course') === 'standardization'
}

function mean(vals: number[]) {
  return vals.reduce((a, b) => a + b, 0) / vals.length
}

export function valueOf(s: AnyScore, key: ReviewKey): number {
  return key === 'overall' ? s.overallLevel : (s[key] as number)
}

// Best available reference per criterion.
// Certification: panel benchmark, then (overall only) Rasch calibration, then
// the mean of senior raters' scores.
// Standardization: the admin's agreed reference scores if set, otherwise the
// mean of the other raters' scores. No Rasch fallback, so the rater can be
// told plainly whether they were compared with a reference or with the group.
export function referenceFor(test: Test, key: ReviewKey, others: AnyScore[], standardization: boolean): Reference | null {
  if (standardization) {
    if (test.standardizationReference) return { value: test.standardizationReference[key], source: 'reference' }
    if (others.length >= MIN_OTHER_SCORES) {
      return { value: mean(others.map(s => valueOf(s, key))), source: 'group', n: others.length }
    }
    return null
  }
  if (test.benchmark) return { value: test.benchmark[key], source: 'benchmark' }
  if (key === 'overall' && test.calibratedLevel != null) return { value: test.calibratedLevel, source: 'calibrated' }
  if (others.length >= MIN_OTHER_SCORES) {
    return { value: mean(others.map(s => valueOf(s, key))), source: 'senior', n: others.length }
  }
  return null
}

// References and suggested flags for one rater's assignment.
// peerIds: whose scores count as "others" (senior raters for certification;
// anyone who can do standardization work for standardization). The rater's
// own assignment is always excluded.
export function suggestFeedback(
  assignment: Assignment,
  tests: Test[],
  raterScoreMap: Map<string, AnyScore>,
  allTestScores: AnyScore[],
  peerIds: Set<string>,
): { references: Map<string, Partial<Record<ReviewKey, Reference>>>; suggested: Flags } {
  const standardization = isStandardizationAssignment(assignment)
  const references = new Map<string, Partial<Record<ReviewKey, Reference>>>()
  const suggested: Flags = {}
  for (const test of tests) {
    const others = allTestScores.filter(s =>
      s.testDocId === test.id && peerIds.has(s.raterId) && s.assignmentId !== assignment.id)
    const refs: Partial<Record<ReviewKey, Reference>> = {}
    for (const { key } of REVIEW_KEYS) {
      const r = referenceFor(test, key, others, standardization)
      if (r) refs[key] = r
    }
    references.set(test.id, refs)
    const rs = raterScoreMap.get(test.id)
    if (!rs) continue
    suggested[test.id] = {}
    for (const { key } of REVIEW_KEYS) {
      const r = refs[key]
      if (r) suggested[test.id][key] = suggestFlag(valueOf(rs, key), r.value)
    }
  }
  return { references, suggested }
}

// The review doc to store on the assignment: only tests still on it, only
// flags actually set, and (standardization) what each test was compared with.
export function buildReview(assignment: Assignment, tests: Test[], flags: Flags, releasedAt: AssignmentReview['releasedAt']): AssignmentReview {
  const kept: Flags = {}
  for (const t of tests) {
    const row = flags[t.id]
    if (row && Object.keys(row).length) kept[t.id] = row
  }
  const review: AssignmentReview = { releasedAt, flags: kept }
  if (isStandardizationAssignment(assignment)) {
    review.basis = Object.fromEntries(
      Object.keys(kept).map(id => [id, tests.find(t => t.id === id)?.standardizationReference ? 'reference' : 'group']),
    )
  }
  return review
}
