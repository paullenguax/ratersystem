import { useEffect, useState } from 'react'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { Copy, Eye, EyeOff, Pause, Play, Presentation, Radio } from 'lucide-react'
import { db } from '@/lib/firebase'
import type { PracticeScore, PracticeSession } from '@/types'
import { closePracticeSession, currentRound, deletePracticeScores, levelColour, practiceUrl, scoreRound } from '@/lib/practice'
import { DIMENSIONS } from '@/features/scoring/IcaoSliders'
import { Button } from '@/components/ui/button'

const seconds = (t: unknown) => (t as { seconds?: number } | null)?.seconds ?? Number.MAX_SAFE_INTEGER

// The course's live practice session (if any) and its scores, kept up to
// date. Found by courseId, so it survives a reload of the Teach page.
export function useCoursePractice(courseId: string | undefined) {
  const [session, setSession] = useState<PracticeSession | null>(null)
  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [scoreState, setScoreState] = useState<{ sessionId: string; scores: PracticeScore[]; error?: boolean } | null>(null)

  useEffect(() => {
    if (!courseId) return
    return onSnapshot(
      query(collection(db, 'practice_sessions'), where('courseId', '==', courseId), where('status', '==', 'active')),
      snap => {
        const live = snap.docs.map(d => ({ id: d.id, ...d.data() }) as PracticeSession)
          .sort((a, b) => seconds(b.createdAt) - seconds(a.createdAt))
        setSession(live[0] ?? null)
        setSessionLoaded(true)
      },
      err => { console.error('useCoursePractice: sessions', err); setSessionLoaded(true) },
    )
  }, [courseId])

  const sessionId = session?.id
  useEffect(() => {
    if (!sessionId) return
    return onSnapshot(
      query(collection(db, 'practice_scores'), where('sessionId', '==', sessionId)),
      snap => setScoreState({ sessionId, scores: snap.docs.map(d => ({ id: d.id, ...d.data() }) as PracticeScore) }),
      err => { console.error('useCoursePractice: scores', err); setScoreState({ sessionId, scores: [], error: true }) },
    )
  }, [sessionId])

  const current = scoreState?.sessionId === sessionId ? scoreState : null
  // This recording's scores only — earlier ones on the same link are kept but not shown
  const round = session ? currentRound(session) : 1
  const scores = current ? current.scores.filter(s => scoreRound(s) === round) : null
  return { session, sessionLoaded, scores, scoresError: !!current?.error }
}

// Levels only, in an order that says nothing about who submitted when
export function anonymousRows(scores: PracticeScore[]): number[][] {
  return [...scores]
    .sort((a, b) => a.sortKey - b.sortKey)
    .map(s => [...DIMENSIONS.map(d => s[d.key]), s.overallLevel])
}

export function PracticePanel({ session, scores, scoresError, isPlaying, onPlay, showing, onShow }: {
  session: PracticeSession
  scores: PracticeScore[] | null
  scoresError: boolean
  isPlaying: boolean
  onPlay?: () => void
  // What of this session the class screen has up now
  showing: 'join' | 'results' | null
  onShow: (what: 'join' | 'results') => void
}) {
  const [copied, setCopied] = useState(false)
  const [hideNames, setHideNames] = useState(false)
  const list = scores ?? []
  const rows = hideNames
    ? [...list].sort((a, b) => a.sortKey - b.sortKey)
    : [...list].sort((a, b) => seconds(a.submittedAt) - seconds(b.submittedAt))

  async function copyLink() {
    await navigator.clipboard.writeText(practiceUrl(session.code))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function clear() {
    if (confirm(`Delete all ${list.length} scores for this session? This cannot be undone.`)) await deletePracticeScores(list)
  }

  async function close() {
    if (confirm('Close this practice session? Nobody will be able to submit after that. The scores are kept.')) await closePracticeSession(session.id)
  }

  return (
    <section aria-label="Practice session" className="rounded-md border-2 border-green-600/40 px-4 py-3 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Radio className="size-4 text-green-700" />
        <h2 className="text-lg font-semibold">{session.title}</h2>
        <span className="text-sm text-muted-foreground">{list.length} submitted</span>
        <code className="ml-auto text-xs bg-muted px-1.5 py-0.5 rounded font-mono">{session.code}</code>
        <Button size="sm" variant="outline" onClick={copyLink}><Copy className="size-3.5 mr-1.5" />{copied ? 'Copied!' : 'Copy link'}</Button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {onPlay && (
          <Button size="sm" onClick={onPlay}>
            {isPlaying ? <Pause className="size-3.5 mr-1.5" /> : <Play className="size-3.5 mr-1.5" />}{isPlaying ? 'Pause' : 'Play recording'}
          </Button>
        )}
        <Button size="sm" variant={showing === 'join' ? 'secondary' : 'outline'} aria-pressed={showing === 'join'} onClick={() => onShow('join')}>
          <Presentation className="size-3.5 mr-1.5" /> Show join link
        </Button>
        <Button size="sm" variant={showing === 'results' ? 'secondary' : 'outline'} aria-pressed={showing === 'results'} onClick={() => onShow('results')}>
          <Presentation className="size-3.5 mr-1.5" /> Show results (no names)
        </Button>
        <span className="ml-auto flex gap-2">
          {list.length > 0 && <Button size="sm" variant="ghost" onClick={clear}>Clear scores</Button>}
          <Button size="sm" variant="ghost" onClick={close}>Close session</Button>
        </span>
      </div>
      {scoresError ? (
        <p className="text-sm text-destructive">Couldn’t load the scores. Sign out and back in; if it still fails, ask an admin to check you’re set as a trainer.</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">Waiting for scores…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-left py-1 font-medium">
                  <button type="button" className="inline-flex items-center gap-1.5" onClick={() => setHideNames(h => !h)}>
                    Name {hideNames ? <Eye className="size-3.5" aria-label="Show names" /> : <EyeOff className="size-3.5" aria-label="Hide names" />}
                  </button>
                </th>
                {DIMENSIONS.map(d => <th key={d.key} title={d.label} className="px-1 py-1 text-xs font-medium">{d.label.slice(0, 4)}</th>)}
                <th className="px-1 py-1 text-xs font-medium">Overall</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={s.id} className="border-b last:border-0">
                  <td className="py-1">{hideNames ? `Rater ${i + 1}` : s.participantName}</td>
                  {[...DIMENSIONS.map(d => s[d.key]), s.overallLevel].map((n, j) => (
                    <td key={j} className="px-1 py-1 text-center">
                      <span className={`inline-block text-xs font-bold px-1.5 py-0.5 rounded border ${levelColour(n)}`}>{n}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
