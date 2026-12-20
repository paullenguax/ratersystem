import { deleteField, doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import type { Assignment } from '@/types'

// A published certification set is closed to its rater, but they can still
// read their own assignment doc. So its released feedback moves to the
// admin-only assignment_review_archive. The archivePublishedReview trigger in
// functions/index.js does the same on the server, for any other way a set
// gets published; this one also tidies sets published before it existed.
export function needsArchiving(a: Assignment) {
  return a.status === 'published' && (a.category ?? 'rater_course') === 'rater_course' && !!a.review
}

export async function archiveReview(a: Assignment) {
  const batch = writeBatch(db)
  batch.set(doc(db, 'assignment_review_archive', a.id), {
    review: a.review,
    raterId: a.raterId ?? null,
    raterName: a.raterName ?? null,
    sessionName: a.sessionName ?? null,
    archivedAt: serverTimestamp(),
  })
  batch.update(doc(db, 'assignments', a.id), { review: deleteField() })
  await batch.commit()
}
