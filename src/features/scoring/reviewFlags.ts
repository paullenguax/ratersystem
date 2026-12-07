import { Check, ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, type LucideIcon } from 'lucide-react'
import type { ReviewFlag, ReviewKey } from '@/types'

// Shared by the admin "Feedback for rater" panel (AssignmentReviewPage) and
// the rater's "Review your previous set" view (ScoringPage). Flags compare
// the rater's score to a reference without ever showing the reference.

export const REVIEW_KEYS: { key: ReviewKey; label: string; abbr: string }[] = [
  { key: 'pronunciation', label: 'Pronunciation', abbr: 'PRO' },
  { key: 'structure',     label: 'Structure',     abbr: 'STR' },
  { key: 'vocabulary',    label: 'Vocabulary',    abbr: 'VOC' },
  { key: 'fluency',       label: 'Fluency',       abbr: 'FLU' },
  { key: 'comprehension', label: 'Comprehension', abbr: 'COM' },
  { key: 'interactions',  label: 'Interactions',  abbr: 'INT' },
  { key: 'overall',       label: 'Overall',       abbr: 'OVL' },
]

// Harsh = scored lower than the reference. Colour + icon + text together,
// matching the player's accessibility rule (never colour alone).
export const FLAG_META: Record<ReviewFlag, { label: string; icon: LucideIcon; className: string }> = {
  in_line:      { label: 'In line',          icon: Check,        className: 'text-green-800 bg-green-50 border-green-300' },
  harsh:        { label: 'A little harsh',   icon: ArrowDown,    className: 'text-amber-800 bg-amber-50 border-amber-300' },
  lenient:      { label: 'A little lenient', icon: ArrowUp,      className: 'text-amber-800 bg-amber-50 border-amber-300' },
  very_harsh:   { label: 'Much too harsh',   icon: ChevronsDown, className: 'text-red-800 bg-red-50 border-red-300' },
  very_lenient: { label: 'Much too lenient', icon: ChevronsUp,   className: 'text-red-800 bg-red-50 border-red-300' },
}

export const FLAG_ORDER: ReviewFlag[] = ['very_harsh', 'harsh', 'in_line', 'lenient', 'very_lenient']

// Suggestion only — the admin reviews and can change every flag before
// release. Under 0.75 of a band either way is in line; under 1.5 is "a
// little"; 1.5 or more is "much too".
export function suggestFlag(score: number, reference: number): ReviewFlag {
  const diff = score - reference
  const abs = Math.abs(diff)
  if (abs < 0.75) return 'in_line'
  if (abs < 1.5) return diff < 0 ? 'harsh' : 'lenient'
  return diff < 0 ? 'very_harsh' : 'very_lenient'
}
