import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import type { PracticeScore, PracticeSession, Test } from '@/types'

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

export function practiceUrl(code: string): string {
  return `${window.location.origin}/ratersystem/practice/${code}`
}

export function levelColour(n: number) {
  if (n >= 5) return 'text-green-700 bg-green-50 border-green-300'
  if (n === 4) return 'text-blue-700 bg-blue-50 border-blue-300'
  if (n === 3) return 'text-amber-700 bg-amber-50 border-amber-300'
  return 'text-red-700 bg-red-50 border-red-300'
}

// Participants see the title, so it shouldn't give away more than they need
export async function createPracticeSession({ title, trainerId, trainerName, test, courseId }: {
  title: string
  trainerId: string
  trainerName: string
  test?: Test
  courseId?: string
}): Promise<PracticeSession> {
  const payload: Omit<PracticeSession, 'id'> = {
    code: generateCode(),
    title,
    trainerId,
    trainerName,
    status: 'active',
    createdAt: serverTimestamp() as PracticeSession['createdAt'],
    ...(courseId && { courseId }),
    ...(test && {
      testDocId: test.id,
      testSource: 'test_bank' as const,
      // No audioUrl copy: practice_sessions is publicly readable, and the
      // trainer's player reads the recording from test_bank
      testLabel: `#${test.testId ?? '?'} — ${test.candidateName}`,
    }),
  }
  const ref = await addDoc(collection(db, 'practice_sessions'), payload)
  return { id: ref.id, ...payload }
}

export async function closePracticeSession(id: string) {
  await updateDoc(doc(db, 'practice_sessions', id), { status: 'closed' })
}

export async function deletePracticeScores(scores: PracticeScore[]) {
  await Promise.all(scores.map(s => deleteDoc(doc(db, 'practice_scores', s.id))))
}

// ── rounds: several recordings on one link ─────────────────────────────────

export const currentRound = (s: PracticeSession) => s.round ?? 1
export const scoreRound = (s: PracticeScore) => s.round ?? 1

export function sessionRounds(s: PracticeSession): { testDocId?: string; testLabel?: string }[] {
  return s.rounds?.length ? s.rounds : [{ testDocId: s.testDocId, testLabel: s.testLabel }]
}

// Keeps the code, so participants stay on their page: it moves them on to
// scoring the new recording by itself. Earlier rounds' scores are kept.
export async function nextRecordingOnSameLink(s: PracticeSession, test: Test, title: string) {
  const testLabel = `#${test.testId ?? '?'} — ${test.candidateName}`
  await updateDoc(doc(db, 'practice_sessions', s.id), {
    title,
    testDocId: test.id,
    testLabel,
    round: currentRound(s) + 1,
    rounds: [...sessionRounds(s), { testDocId: test.id, testLabel }],
  })
}
