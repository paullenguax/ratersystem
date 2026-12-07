import { httpsCallable } from 'firebase/functions'
import { functions } from '@/lib/firebase'
import type { Test } from '@/types'

// Non-admin pages can't read test_bank directly: it holds reference levels
// (benchmark, calibrated*) and difficulty. These Cloud Functions return only
// the fields a player or picker needs. See getAssignmentTests /
// listTestsForFeedback in functions/index.js.
type SafeTest = Pick<Test, 'id' | 'testId' | 'category' | 'candidateName' | 'candidateNationality' | 'testType' | 'recordingUrl' | 'status'>

// Tests on one of the caller's own assignments, in player order
export async function fetchAssignmentTests(assignmentId: string): Promise<Test[]> {
  const res = await httpsCallable<{ assignmentId: string }, { tests: SafeTest[] }>(functions, 'getAssignmentTests')({ assignmentId })
  return (res.data.tests as Test[]).sort((a, b) => (a.testId ?? 999) - (b.testId ?? 999))
}

// Every test (admin + senior_rater), for the Feedback Report picker
export async function fetchTestsForFeedback(): Promise<Test[]> {
  const res = await httpsCallable<Record<string, never>, { tests: SafeTest[] }>(functions, 'listTestsForFeedback')({})
  return res.data.tests as Test[]
}
