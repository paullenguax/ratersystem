import type { Timestamp } from 'firebase/firestore'

export interface AuditCentre {
  id: string
  name: string
  auditorName: string
  auditorEmail: string
  ccEmail: string
  nextDue: string // YYYY-MM-DD
  notes: string
  // For the Oversight Report
  code?: string
  administrators?: string
  raters?: string
  interlocutors?: string
  active: boolean
  remindersPaused: boolean
  // A new centre: its next audit is the initial one, with the Local Auditor
  // Training Course Record. Cleared when that audit is signed off.
  initialAudit?: boolean
  // Set by the functions in audits.js
  currentAuditId?: string | null
  lastSignedOffDay?: string
}

export interface AuditForm {
  auditDate: string
  declaration: 'A' | 'B' | null
  answers: Record<string, { result: 'yes' | 'no' | 'na' | null; comment: string }>
}
// Sent by the functions: the wording lives in functions/auditForm.js
export interface FormDefinition {
  sections: { id: string; title: string; items: { id: string; no: number; label: string; help: string }[] }[]
  declarations: { A: string; B: string }
}

export interface AuditFile { id: string; name: string; size: number }

export interface CentreAudit {
  id: string
  centreId: string
  centreName: string
  dueDate: string
  status: 'requested' | 'received' | 'returned' | 'signed_off'
  // Missing on audits from before initial audits: they're annual
  kind?: 'initial' | 'annual'
  files: AuditFile[]
  // Initial audits: the record as sent (signed by auditor and trainer), and
  // as counter-signed at sign-off
  trainingRecord?: AuditFile | null
  trainingRecordSigned?: AuditFile
  trainerName?: string
  feedback?: { ratings: Record<FeedbackKey, number>; comments: Record<FeedbackKey, string>; by: string; at: Timestamp }
  // Set when the form was filled in online
  form?: AuditForm | null
  auditDate?: string
  exceptions?: { id: string; label: string; section: string; result: 'no' | 'na'; comment: string }[] | null
  result?: 'standard' | 'non_standard'
  signedCopy?: AuditFile
  submittedBy?: string
  submittedAt?: Timestamp
  returnNote?: string
  returnedBy?: string
  returnedDay?: string
  signedOffBy?: string
  signedOffAt?: Timestamp
  signOffNote?: string
  lastEmailError?: string | null
  lastEmailedDay?: string
  emailLog: { kind: string; to: string; at: Timestamp; by?: string }[]
  history: { files: AuditFile[]; signedCopy?: AuditFile; submittedBy: string; submittedAt: Timestamp; returnNote: string; returnedBy: string; returnedAt: Timestamp }[]
  // Where the files were last copied to in SharePoint
  sharePoint?: { folderUrl: string; count: number; by: string; at: Timestamp }
}

export type FeedbackKey = 'A' | 'B' | 'C' | 'D'
export const FEEDBACK_QUESTIONS: Record<FeedbackKey, string> = {
  A: 'The quality of the training',
  B: 'The clarity of the training',
  C: 'The manner of the Trainer',
  D: 'The overall professionalism of the Trainer',
}

export interface AuditSettings {
  remindersOn: boolean
  reminderDays: number[]
  escalateAfterDays: number
  signOffWithinDays: number
  signOffEmails: string[]
  leadAuditor: string
  alertEmails: string[]
  replyTo: string
  // Folder on the SUPERADMIN SharePoint site; each centre gets {folder}/{centre}/{year}
  sharePointFolder: string
  // Also sent the welcome email after an initial audit (the trainer, say)
  welcomeCc: string[]
  form?: { path: string; name: string } | null
}

// Keep in step with DEFAULTS in functions/auditLogic.js
export const DEFAULT_SETTINGS: AuditSettings = {
  remindersOn: false,
  reminderDays: [-30, -14, -3, 7, 14],
  escalateAfterDays: 21,
  signOffWithinDays: 3,
  signOffEmails: ['paul@lenguax.com'],
  leadAuditor: 'Paul Read',
  alertEmails: [],
  replyTo: '',
  sharePointFolder: 'Centre Audits',
  welcomeCc: [],
}

export type CentreState = 'chase' | 'overdue' | 'sign_off' | 'action' | 'returned' | 'due' | 'incomplete' | 'signed_off' | 'not_due' | 'inactive'

export const STATE_INFO: Record<CentreState, { label: string; className: string }> = {
  chase:      { label: 'Needs personal reminder', className: 'text-red-800 bg-red-50 border-red-200' },
  overdue:    { label: 'Overdue',                 className: 'text-red-800 bg-red-50 border-red-200' },
  sign_off:   { label: 'Awaiting sign-off',       className: 'text-blue-800 bg-blue-50 border-blue-200' },
  action:     { label: 'Non-Standard: action needed', className: 'text-red-800 bg-red-50 border-red-200' },
  returned:   { label: 'Changes requested',       className: 'text-amber-800 bg-amber-50 border-amber-200' },
  due:        { label: 'Requested',               className: 'text-amber-800 bg-amber-50 border-amber-200' },
  incomplete: { label: 'Details missing',         className: 'text-amber-800 bg-amber-50 border-amber-200' },
  signed_off: { label: 'Signed off',              className: 'text-teal-800 bg-teal-50 border-teal-200' },
  not_due:    { label: 'Not due yet',             className: 'text-muted-foreground bg-muted' },
  inactive:   { label: 'Inactive',                className: 'text-muted-foreground bg-muted' },
}

export const londonDay = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())

export const daysPast = (due: string, today: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86400000)

export function centreState(c: AuditCentre, audit: CentreAudit | undefined, settings: AuditSettings, today: string): CentreState {
  if (!c.active) return 'inactive'
  if (audit?.status === 'received') return 'sign_off'
  if (!c.nextDue || !c.auditorEmail) return 'incomplete'
  if (audit?.status === 'returned' && audit.result === 'non_standard') {
    return audit.returnedDay && daysPast(audit.returnedDay, today) >= settings.escalateAfterDays ? 'chase' : 'action'
  }
  const late = daysPast(c.nextDue, today)
  if (late >= settings.escalateAfterDays) return 'chase'
  if (late > 0) return 'overdue'
  if (audit?.status === 'returned') return 'returned'
  if (audit) return 'due'
  return c.lastSignedOffDay ? 'signed_off' : 'not_due'
}

export function addYear(day: string): string {
  const next = `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`
  return next.endsWith('-02-29') ? next.replace(/29$/, '28') : next
}

export const showDay = (day?: string) => day
  ? new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—'
export const showTime = (t?: Timestamp) => t
  ? t.toDate().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—'
export const showSize = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Please try again.'
export const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/
