import type { Assignment } from '@/types'

// What to call an assignment's state anywhere it's shown. status alone
// misleads: it flips to 'submitted' as soon as every test has a score, while
// the rater can still change answers until they click "Yes, that's my
// scores" (confirmedAt). See CLAUDE.md "Assignment lifecycle".

export type AssignmentState = 'pending' | 'awaiting_confirmation' | 'confirmed' | 'reviewed' | 'published'

export function assignmentState(a: Pick<Assignment, 'status' | 'confirmedAt'>): AssignmentState {
  if (a.status === 'published') return 'published'
  if (a.status === 'reviewed') return 'reviewed'
  if (a.confirmedAt) return 'confirmed'
  if (a.status === 'submitted') return 'awaiting_confirmation'
  return 'pending'
}

const LABEL: Record<AssignmentState, string> = {
  pending: 'Pending',
  awaiting_confirmation: 'Not confirmed',
  confirmed: 'Confirmed',
  reviewed: 'Reviewed',
  published: 'Published',
}

const VARIANT: Record<AssignmentState, 'default' | 'secondary' | 'outline'> = {
  pending: 'secondary',
  awaiting_confirmation: 'secondary',
  confirmed: 'default',
  reviewed: 'outline',
  published: 'outline',
}

// Sort order, earliest stage first
const ORDER: Record<AssignmentState, number> = {
  pending: 0, awaiting_confirmation: 1, confirmed: 2, reviewed: 3, published: 4,
}

export const assignmentStatusLabel = (a: Pick<Assignment, 'status' | 'confirmedAt'>) => LABEL[assignmentState(a)]
export const assignmentStatusVariant = (a: Pick<Assignment, 'status' | 'confirmedAt'>) => VARIANT[assignmentState(a)]
export const assignmentStatusOrder = (a: Pick<Assignment, 'status' | 'confirmedAt'>) => ORDER[assignmentState(a)]
