import { useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import { db } from '@/lib/firebase'
import { fetchAssignmentTests } from '@/lib/safeTests'
import type { Assignment, ReviewKey, Score, StandardizationScore, Test } from '@/types'
import { Button } from '@/components/ui/button'
import { FLAG_META, REVIEW_KEYS } from './reviewFlags'

// The rater's read-only look back at a finished set: their own scores and
// the recordings, plus the admin-approved indicators once feedback has been
// released (assignment.review). The reference levels never reach this page.

// Used for both certification sets (Scoring page) and standardization sets
// (Standardization page); each page lists only its own category.
type Category = 'rater_course' | 'standardization'
type AnyScore = Score | StandardizationScore

// Certification sets: viewable from confirmation until published, feedback
// or not. Once published they're gone for good, so raters can't keep exam
// recordings and indicators to compare notes later. getAssignmentTests in
// functions/index.js refuses their recordings too, and requestSelfAssignment
// applies the same rule when /take-test finds the rater has already finished.
// Standardization sets are never published: their feedback stays.
export function isReviewable(a: Assignment, category: Category = 'rater_course') {
  if ((a.category ?? 'rater_course') !== category) return false
  if (category === 'rater_course') return Boolean(a.confirmedAt) && a.status !== 'published'
  return Boolean(a.review) || (Boolean(a.confirmedAt) && a.status !== 'published')
}

async function fetchViewableSets(uid: string, category: Category): Promise<Assignment[]> {
  const snap = await getDocs(query(collection(db, 'assignments'), where('raterId', '==', uid)))
  const millis = (a: Assignment) => a.review?.releasedAt?.toMillis() ?? a.confirmedAt?.toMillis() ?? 0
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as Assignment)
    .filter(a => isReviewable(a, category))
    .sort((a, b) => millis(b) - millis(a))
}

export function useViewableSets(uid: string | undefined, category: Category = 'rater_course') {
  return useQuery({
    queryKey: ['my-viewable-sets', uid, category],
    queryFn: () => fetchViewableSets(uid!, category),
    enabled: !!uid,
  })
}

async function fetchReviewData(a: Assignment): Promise<{ tests: Test[]; scores: Map<string, AnyScore> }> {
  const scoresCollection = (a.category ?? 'rater_course') === 'standardization' ? 'standardization_scores' : 'scores'
  const [tests, scoreSnap] = await Promise.all([
    fetchAssignmentTests(a.id),
    // raterId filter: the rules only let a rater read their own scores
    getDocs(query(collection(db, scoresCollection), where('assignmentId', '==', a.id), where('raterId', '==', a.raterId))),
  ])
  // fetchAssignmentTests sorts as the player does, so Candidate A matches
  const scores = new Map<string, AnyScore>()
  scoreSnap.docs.forEach(d => {
    const s = { id: d.id, ...d.data() } as AnyScore
    scores.set(s.testDocId, s)
  })
  return { tests, scores }
}

function scoreFor(s: AnyScore, key: ReviewKey) {
  return key === 'overall' ? s.overallLevel : s[key]
}

export function PreviousSetReviewList({ uid, onOpen, category = 'rater_course' }: { uid: string; onOpen: (a: Assignment) => void; category?: Category }) {
  const { data: sets = [] } = useViewableSets(uid, category)
  if (!sets.length) return null

  return (
    <div className="space-y-3">
      {sets.map(a => (
        <button
          key={a.id}
          onClick={() => onOpen(a)}
          className="w-full text-left rounded-lg border border-primary/40 bg-primary/5 p-4 hover:bg-primary/10 transition-colors"
        >
          <p className="font-medium">{a.review ? 'Feedback on your submitted set' : 'Your submitted set'}</p>
          <p className="text-sm text-muted-foreground mt-0.5">
            {a.sessionName} · {a.review
              ? 'listen again and see how your scores compared'
              : category === 'standardization'
                ? 'submitted: your feedback will appear here once it\'s released'
                : 'view only: listen again and see the scores you gave'}
          </p>
        </button>
      ))}
    </div>
  )
}

export function PreviousSetReview({ assignment, anonymise, onBack }: {
  assignment: Assignment
  anonymise: boolean
  onBack: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['my-review-data', assignment.id],
    queryFn: () => fetchReviewData(assignment),
  })
  const [speed, setSpeed] = useState(1)
  const standardization = (assignment.category ?? 'rater_course') === 'standardization'

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronLeft className="size-4" /> My Assignments
        </Button>
      </div>
      <div>
        <h1 className="text-2xl font-semibold">{assignment.review ? 'Feedback on your submitted set' : 'Your submitted set'}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {assignment.sessionName}. Your scores are submitted and can no longer be changed, but you can
          listen to each recording again alongside the scores you gave.{' '}
          {standardization
            ? (assignment.review
              ? <>The indicators show where your scores were in line and where they were harsher or more lenient. Under each recording it says what your scores were compared with: the reference level agreed for that recording, or the scores the rest of the group gave.</>
              : <>Your feedback will appear here once it's released.</>)
            : (assignment.review
              ? <>The indicators show where your scores were in line with the expected level and where they were harsher or more lenient. See your trainer's email for detailed comments.</>
              : <>We'll be in touch with your feedback.</>)}
          {!standardization && <> This set stays here until your scores are published, then it's removed.</>}
        </p>
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Playback speed</span>
        {[0.75, 1, 1.25, 1.5].map(s => (
          <button
            key={s}
            type="button"
            onClick={() => setSpeed(s)}
            aria-pressed={speed === s}
            className={`px-2 py-0.5 rounded font-medium border transition-colors ${
              speed === s ? 'bg-primary text-primary-foreground border-primary' : 'border-input hover:text-foreground'
            }`}
          >
            {s}×
          </button>
        ))}
      </div>

      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-4">
          {data.tests.map((test, i) => {
            const score = data.scores.get(test.id)
            const flags = assignment.review?.flags[test.id] ?? {}
            const label = anonymise ? `Candidate ${String.fromCharCode(65 + i)}` : test.candidateName
            return (
              <section key={test.id} className="rounded-lg border p-4 space-y-3" aria-label={label}>
                <h2 className="font-medium">{label}</h2>
                {standardization && assignment.review?.basis?.[test.id] && (
                  <p className="text-xs text-muted-foreground">
                    {assignment.review.basis[test.id] === 'reference'
                      ? 'Compared with the reference level agreed for this recording.'
                      : 'Compared with the scores the rest of the group gave this recording.'}
                  </p>
                )}
                {test.recordingUrl ? (
                  <audio
                    controls
                    controlsList="nodownload"
                    onContextMenu={e => e.preventDefault()}
                    onPlay={e => { e.currentTarget.playbackRate = speed }}
                    onLoadedMetadata={e => { e.currentTarget.playbackRate = speed }}
                    className="w-full"
                    src={test.recordingUrl}
                    preload="none"
                  />
                ) : (
                  <p className="text-sm text-amber-800">No recording available.</p>
                )}
                {score ? (
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {REVIEW_KEYS.map(({ key, label: dimLabel }) => {
                      const flag = flags[key]
                      const meta = flag ? FLAG_META[flag] : null
                      const Icon = meta?.icon
                      return (
                        <li
                          key={key}
                          className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-sm ${key === 'overall' ? 'sm:col-span-2 font-medium' : ''}`}
                        >
                          <span>{dimLabel}: <span className="font-semibold">{scoreFor(score, key)}</span></span>
                          {meta && Icon && (
                            <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs ${meta.className}`}>
                              <Icon className="size-3.5" aria-hidden="true" />
                              {meta.label}
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">You didn't score this one.</p>
                )}
                {score && 'comments' in score && score.comments && (
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap"><span className="font-medium text-foreground">Your comments:</span> {score.comments}</p>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
