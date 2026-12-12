import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import {
  collection, getDocs, getDoc, query, where,
  addDoc, updateDoc, doc, serverTimestamp, onSnapshot,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { useAuth } from '@/context/AuthContext'
import { canvasOAuthUrl } from '@/lib/canvasAuthUrl'
import type { PracticeSession, PracticeScore } from '@/types'
import { currentRound, scoreRound } from '@/lib/practice'
import { IcaoSliders, type DimScores } from '@/features/scoring/IcaoSliders'
import { Button } from '@/components/ui/button'

type PageState = 'loading' | 'not-found' | 'closed' | 'name-entry' | 'scoring' | 'done'

function levelColour(n: number) {
  if (n >= 5) return 'text-green-700 bg-green-50 border-green-300'
  if (n === 4) return 'text-blue-700 bg-blue-50 border-blue-300'
  if (n === 3) return 'text-amber-700 bg-amber-50 border-amber-300'
  return 'text-red-700 bg-red-50 border-red-300'
}

const LS_KEY = (code: string) => `practice_${code}`

interface StoredSubmission {
  name: string
  docId: string
  round?: number
}

export function PracticeScorePage() {
  const { code } = useParams<{ code: string }>()
  const { user, loading: authLoading } = useAuth()
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<PracticeSession | null>(null)
  const [name, setName] = useState('')
  const [showAnonymousForm, setShowAnonymousForm] = useState(false)
  const [scores, setScores] = useState<DimScores>([null, null, null, null, null, null])
  const [showErrors, setShowErrors] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [existingDocId, setExistingDocId] = useState<string | null>(null)
  // Set when the trainer moves the same link on to another recording
  const [movedOn, setMovedOn] = useState(false)
  const roundRef = useRef<number | null>(null)

  // Load and validate the session itself — independent of identity.
  useEffect(() => {
    if (!code) { setPageState('not-found'); return }

    async function load() {
      const snap = await getDocs(query(collection(db, 'practice_sessions'), where('code', '==', code!.toUpperCase())))
      if (snap.empty) { setPageState('not-found'); return }

      const s = { id: snap.docs[0].id, ...snap.docs[0].data() } as PracticeSession
      setSession(s)
      if (s.status === 'closed') setPageState('closed')
      // otherwise stays 'loading' — the identity-resolution effect below picks up from here
    }

    load()
  }, [code])

  // Follow the session live: the trainer may close it, or keep the link and
  // move everyone on to the next recording.
  const sessionId = session?.id
  useEffect(() => {
    if (!sessionId) return
    return onSnapshot(doc(db, 'practice_sessions', sessionId), snap => {
      if (!snap.exists()) return
      const s = { id: snap.id, ...snap.data() } as PracticeSession
      const round = currentRound(s)
      if (roundRef.current !== null && round !== roundRef.current) {
        setExistingDocId(null)
        setScores([null, null, null, null, null, null])
        setShowErrors(false)
        setMovedOn(true)
        setPageState(p => (p === 'done' || p === 'scoring' ? 'scoring' : p))
      }
      roundRef.current = round
      setSession(s)
      if (s.status === 'closed') setPageState('closed')
    })
  }, [sessionId])

  // Once the session is confirmed open AND auth state has settled, decide
  // whether this is a Canvas-identified participant (skip straight to
  // scoring, or straight to 'done' if they already have a score) or an
  // anonymous one (falls back to the existing localStorage-based flow).
  useEffect(() => {
    if (!session || session.status === 'closed' || authLoading || pageState !== 'loading') return

    async function resolveIdentity() {
      if (user) {
        const personSnap = await getDoc(doc(db, 'people', user.uid))
        setName((personSnap.data()?.name as string | undefined) ?? user.email ?? 'You')

        // Ask only for this person's own score: the rules let a non-admin read
        // nothing else in practice_scores, so a session-wide query is refused
        // outright. A failed lookup must not strand them on the loading screen,
        // so it is treated as "no score yet".
        let mine: PracticeScore | undefined
        try {
          const scoresSnap = await getDocs(query(
            collection(db, 'practice_scores'),
            where('sessionId', '==', session!.id),
            where('raterId', '==', user.uid),
          ))
          mine = scoresSnap.docs.map(d => ({ id: d.id, ...d.data() }) as PracticeScore)
            .find(s => scoreRound(s) === currentRound(session!))
        } catch (err) {
          console.error('PracticeScorePage: could not look up existing score', err)
        }

        if (mine) {
          setExistingDocId(mine.id)
          setPageState('done')
        } else {
          setExistingDocId(null)
          setScores([null, null, null, null, null, null])
          setPageState('scoring')
        }
      } else {
        const stored: StoredSubmission | null = JSON.parse(localStorage.getItem(LS_KEY(code!)) ?? 'null')
        if (stored && (stored.round ?? 1) === currentRound(session!)) {
          setName(stored.name)
          setExistingDocId(stored.docId)
          setPageState('done')
        } else if (stored) {
          // Scored an earlier recording on this link: same name, next recording
          setName(stored.name)
          setPageState('scoring')
        } else {
          setPageState('name-entry')
        }
      }
    }

    resolveIdentity()
  }, [session, user, authLoading, pageState, code])

  // Keyboard shortcut: 1–6 fills next unscored dimension
  useEffect(() => {
    if (pageState !== 'scoring') return
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const n = parseInt(e.key)
      if (n >= 1 && n <= 6) {
        setScores(prev => {
          const next = [...prev] as DimScores
          const firstNull = next.findIndex(v => v === null)
          if (firstNull !== -1) next[firstNull] = n
          return next
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pageState])

  function startScoring() {
    if (!name.trim()) return
    setScores([null, null, null, null, null, null])
    setShowErrors(false)
    setPageState('scoring')
  }

  async function handleSubmit() {
    if (!session || scores.some(s => s === null)) {
      setShowErrors(true)
      return
    }
    if (existingDocId && !confirm('Replace your previous scores for this test?')) return
    const [p, st, v, fl, c, inter] = scores as number[]
    const overall = Math.min(p, st, v, fl, c, inter)
    setSubmitting(true)
    try {
      const payload: Omit<PracticeScore, 'id'> = {
        sessionId: session.id,
        sessionCode: session.code,
        participantName: name.trim(),
        ...(user ? { raterId: user.uid, raterName: name.trim() } : {}),
        pronunciation: p, structure: st, vocabulary: v,
        fluency: fl, comprehension: c, interactions: inter,
        overallLevel: overall,
        round: currentRound(session),
        sortKey: Math.random(),
        submittedAt: serverTimestamp() as PracticeScore['submittedAt'],
      }

      let docId = existingDocId
      if (docId) {
        await updateDoc(doc(db, 'practice_scores', docId), {
          pronunciation: p, structure: st, vocabulary: v,
          fluency: fl, comprehension: c, interactions: inter,
          overallLevel: overall,
          submittedAt: serverTimestamp(),
        })
      } else {
        const ref = await addDoc(collection(db, 'practice_scores'), payload)
        docId = ref.id
      }

      // Identified participants are looked up fresh from Firestore each
      // load (works across devices), so only the anonymous path needs the
      // localStorage fallback.
      if (!user) {
        localStorage.setItem(LS_KEY(code!), JSON.stringify({ name: name.trim(), docId, round: currentRound(session) } satisfies StoredSubmission))
      }
      setExistingDocId(docId)
      setMovedOn(false)
      setPageState('done')
    } finally {
      setSubmitting(false)
    }
  }

  const allScored = scores.every(s => s !== null)
  const overall = allScored ? Math.min(...(scores as number[])) : null
  const submitLabel = existingDocId ? 'Update scores' : 'Submit scores'
  const readyToSubmit = allScored && !submitting

  // ── shell ──────────────────────────────────────────────────────────────

  function Shell({ children }: { children: React.ReactNode }) {
    return (
      <div className="min-h-screen bg-background">
        <div className="border-b px-4 py-3 flex items-center gap-3">
          <div className="size-7 rounded bg-primary flex items-center justify-center shrink-0">
            <span className="text-primary-foreground text-xs font-bold">L</span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-none">Lenguax Practice</p>
            {session && <p className="text-xs text-muted-foreground mt-0.5 truncate">{session.title}</p>}
          </div>
        </div>
        <div className="px-4 py-6 max-w-lg mx-auto">
          {children}
        </div>
      </div>
    )
  }

  // ── states ─────────────────────────────────────────────────────────────

  if (pageState === 'loading') {
    return (
      <Shell>
        <p className="text-muted-foreground text-sm text-center py-20">Loading…</p>
      </Shell>
    )
  }

  if (pageState === 'not-found') {
    return (
      <Shell>
        <div className="text-center py-20 space-y-2">
          <p className="font-semibold">Session not found</p>
          <p className="text-sm text-muted-foreground">Check the link and try again.</p>
        </div>
      </Shell>
    )
  }

  if (pageState === 'closed') {
    return (
      <Shell>
        <div className="text-center py-20 space-y-2">
          <p className="font-semibold">This session is closed</p>
          <p className="text-sm text-muted-foreground">The trainer has ended this practice session.</p>
        </div>
      </Shell>
    )
  }

  if (pageState === 'done') {
    return (
      <Shell>
        <div className="space-y-6 py-8">
          <div className="text-center space-y-2">
            <div className="text-4xl">✓</div>
            <p className="text-xl font-semibold">Scores submitted</p>
            <p className="text-sm text-muted-foreground">Thanks, {name}. Your trainer can see your results.</p>
            <p className="text-sm text-muted-foreground">Keep this page open: if your trainer plays another recording, it moves on by itself.</p>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              setScores([null, null, null, null, null, null])
              setShowErrors(false)
              setPageState('scoring')
            }}
          >
            Re-score this test
          </Button>
        </div>
      </Shell>
    )
  }

  if (pageState === 'name-entry') {
    return (
      <Shell>
        <div className="space-y-6">
          <div>
            <h1 className="text-xl font-semibold">Sign in to start</h1>
            <p className="text-sm text-muted-foreground mt-1">Your trainer will see your name next to your scores.</p>
          </div>

          {!showAnonymousForm ? (
            <div className="space-y-3">
              <a
                href={canvasOAuthUrl(`practice:${encodeURIComponent(session!.code)}`)}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-input bg-white px-4 py-3 text-sm font-medium shadow-sm hover:bg-muted/50 transition-colors"
              >
                Continue with Canvas
              </a>
              <button
                type="button"
                onClick={() => setShowAnonymousForm(true)}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
              >
                I don't have a Canvas account
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Your name"
                value={name}
                onChange={e => setName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') startScoring() }}
                autoFocus
                className="w-full border border-input rounded-lg px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <Button className="w-full" disabled={!name.trim()} onClick={startScoring}>
                Start scoring
              </Button>
              <p className="text-xs text-muted-foreground text-center">
                Scores submitted this way can't be added to the standardization pool.
              </p>
              <button
                type="button"
                onClick={() => setShowAnonymousForm(false)}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
              >
                Back
              </button>
            </div>
          )}
        </div>
      </Shell>
    )
  }

  // scoring state
  return (
    <div className="min-h-screen bg-background pb-24">
      <div className="border-b px-4 py-3 flex items-center gap-3">
        <div className="size-7 rounded bg-primary flex items-center justify-center shrink-0">
          <span className="text-primary-foreground text-xs font-bold">L</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-none">Lenguax Practice</p>
          {session && <p className="text-xs text-muted-foreground mt-0.5 truncate">{session.title}</p>}
        </div>
        <span className="text-xs text-muted-foreground shrink-0">{name}</span>
      </div>

      <div className="px-4 py-6 max-w-lg mx-auto space-y-5">

        {/* The trainer plays the recording (e.g. over speakers in the room)
            for the whole group from the admin session view — participants
            just listen and score, they don't get their own player. */}
        {movedOn ? (
          <div className="rounded-lg bg-blue-50 px-4 py-3 border border-blue-200 text-sm text-blue-900 font-medium">
            New recording — listen and score it below.
          </div>
        ) : (
          <div className="rounded-lg bg-muted/40 px-4 py-3 border text-sm text-muted-foreground">
            Your trainer is playing the recording — listen and score below.
          </div>
        )}

        <IcaoSliders scores={scores} onChange={setScores} showErrors={showErrors} />

        {/* Ready-to-submit banner — bridges "I just finished the sliders"
            and "there's a save action below," which was easy to miss */}
        {readyToSubmit && (
          <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-800 font-medium">
            ✓ All 6 areas scored — click "{submitLabel}" below to save.
          </div>
        )}

      </div>

      {/* Sticky submit bar — visually shifts once ready */}
      <div className={`fixed bottom-0 left-0 right-0 z-40 border-t backdrop-blur px-4 py-3 transition-colors ${
        readyToSubmit
          ? 'bg-green-100/80 supports-[backdrop-filter]:bg-green-100/70'
          : 'bg-background/95 supports-[backdrop-filter]:bg-background/80'
      }`}>
        <div className="max-w-lg mx-auto flex items-center gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className="text-sm text-muted-foreground shrink-0">Overall</span>
            {overall !== null
              ? <span className={`text-base font-bold px-2 py-0.5 rounded border ${levelColour(overall)}`}>{overall}</span>
              : <span className="text-sm text-muted-foreground">—</span>
            }
            <span className="text-xs text-muted-foreground ml-2 truncate">
              {scores.filter(s => s !== null).length}/6 scored
            </span>
          </div>
          <Button
            onClick={handleSubmit}
            disabled={!allScored || submitting}
            className={`shrink-0 ${readyToSubmit ? 'ring-2 ring-green-500 ring-offset-1' : ''}`}
          >
            {submitting ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
