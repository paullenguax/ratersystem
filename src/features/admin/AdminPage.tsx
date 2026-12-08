import { Link } from 'react-router-dom'
import { RecordingTokensPanel } from './RecordingTokensPanel'
import { RefreshCw, Shuffle, Award, UserPlus, ClipboardList, Search, Mic2, Radio, History, Mail } from 'lucide-react'

const tools = [
  {
    to: '/admin/sign-in-links',
    icon: Mail,
    label: 'Email Sign-in Links',
    description: 'Paste a list of names and emails. Each person gets an email naming the address they sign in with and a link to set a password — logins are created and new people invited as needed.',
  },
  {
    to: '/admin/canvas-enroll',
    icon: UserPlus,
    label: 'Enrol in Canvas',
    description: 'Add someone to a Canvas course section. Looks up existing accounts, detects duplicates, and optionally moves them from a previous section.',
  },
  {
    to: '/admin/enrollment-log',
    icon: ClipboardList,
    label: 'Enrolment Log',
    description: 'Unified log of all Canvas enrolments — WooCommerce purchases and manual enrolments. Flags probable duplicates and name-matched accounts for review.',
  },
  {
    to: '/admin/canvas-sync',
    icon: RefreshCw,
    label: 'Canvas Sync',
    description: 'Match Canvas course enrolments to people in RaterSystem. Add new people or link existing ones to their Canvas email.',
  },
  {
    to: '/admin/canvas-audit',
    icon: Search,
    label: 'Canvas Audit',
    description: 'Health checks: scan for probable duplicate Canvas accounts and students enrolled in multiple sections of the same course.',
  },
  {
    to: '/admin/auto-assign',
    icon: Shuffle,
    label: 'Auto-assign Tests',
    description: 'Generate balanced test assignments: one anchor, difficulty spread, minimal overlap within cohort.',
  },
  {
    to: '/admin/import-historical-scores',
    icon: History,
    label: 'Import Historical Scores',
    description: 'Backfill scores for people missed by the original migration, from a scores CSV and a rater number-to-name map. Matches to existing people — never creates new ones.',
  },
  {
    to: '/admin/cert-assets',
    icon: Award,
    label: 'Certificate Assets',
    description: 'Upload and manage certificate templates, display images, and PSD source files per cert type.',
  },
  {
    to: '/admin/pronunciation',
    icon: Mic2,
    label: 'Pronunciation Tool',
    description: 'Manage language status, check Firebase Storage for missing audio files, and generate voice actor scripts.',
  },
  {
    to: '/practice',
    icon: Radio,
    label: 'Practice Sessions',
    description: 'Run live in-class scoring exercises. Share a link with trainees, collect scores in real time, and toggle name visibility for class discussion.',
  },
]

export function AdminPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Admin Tools</h1>
        <p className="text-sm text-muted-foreground mt-1">Utilities for managing the system.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {tools.map(tool => (
          <Link
            key={tool.to}
            to={tool.to}
            className="flex items-start gap-4 p-4 rounded-lg border hover:bg-muted/50 transition-colors"
          >
            <tool.icon className="size-5 mt-0.5 text-muted-foreground shrink-0" />
            <div>
              <p className="font-medium text-sm">{tool.label}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{tool.description}</p>
            </div>
          </Link>
        ))}
      </div>
      <RecordingTokensPanel />
    </div>
  )
}
