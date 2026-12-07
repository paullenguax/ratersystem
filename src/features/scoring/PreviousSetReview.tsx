import { useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import { db } from '@/lib/firebase'
import type { Assignment, ReviewKey, Score, Test } from '@/types'
import { Button } from '@/components/ui/button'
import { FLAG_META, REVIEW_KEYS } from './reviewFlags'

// The rater's read-only look back at a set the admin has released feedback
// on (assignment.review). Shows their own scores and the admin-approved
// indicators only; the reference levels never reach this page.

async function fetchReviewedAssignments(uid: string): Promise<Assignment[]> {
  const snap = await getDocs(query(collection(db, 'assignments'), where('raterId', '==', uid)))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as Assignment)
    .filter(a => a.review && (a.category ?? 'rater_course') === 'rater_course')
    .sort((a, b) => b.review!.releasedAt.toMillis() - a.review!.releasedAt.toMillis())
}

async function fetchReviewData(a: Assignment): Promise<{ tests: Test[]; scores: Map<string, Score> }> {
  const [testSnap, scoreSnap] = await Promise.all([
    getDocs(collection(db, 'test_bank')),
    getDocs(query(collection(db, 'scores'), where('assignmentId', '==', a.id))),
  ])
  // Same order as the scoring player, so Candidate A here is Candidate A there
  const tests = testSnap.docs
    .map(d => ({ id: d.id, ...d.data() }) as Test)
    .filter(t => a.testDocIds.includes(t.id))
    .sort((x, y) => (x.testId ?? 999) - (y.testId ?? 999))
  const scores = new Map<string, Score>()
  scoreSnap.docs.forEach(d => {
    const s = { id: d.id, ...d.data() } as Score
    scores.set(s.testDocId, s)
  })
  return { tests, scores }
}

function scoreFor(s: Score, key: ReviewKey) {
  return key === 'overall' ? s.overallLevel : s[key]
}

export function PreviousSetReviewList({ uid, onOpen }: { uid: string; onOpen: (a: Assignment) => void }) {
  const { data: reviewed = [] } = useQuery({
    queryKey: ['my-reviews', uid],
    queryFn: () => fetchReviewedAssignments(uid),
  })

  if (!reviewed.length) return null

  return (
    <div className="space-y-3">
      {reviewed.map(a => (
        <button
          key={a.id}
          onClick={() => onOpen(a)}
          className="w-full text-left rounded-lg border border-primary/40 bg-primary/5 p-4 hover:bg-primary/10 transition-colors"
        >
          <p className="font-medium">Review your previous set</p>
          <p className="text-sm text-muted-foreground mt-0.5">
            {a.sessionName} · listen again and see how your scores compared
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

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronLeft className="size-4" /> My Assignments
        </Button>
      </div>
      <div>
        <h1 className="text-2xl font-semibold">Review your previous set</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {assignment.sessionName}. Listen to each recording again alongside the scores you gave.
          The indicators show where your scores were in line with the expected level and where they were
          harsher or more lenient. See your trainer's email for detailed comments.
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
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
