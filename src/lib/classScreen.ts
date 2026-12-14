import { useCallback, useEffect, useRef, useState } from 'react'
import type { CourseMaterial, Test } from '@/types'
import { formatTestNumber } from '@/lib/testNumber'

// The class screen is a second window (/courses/:id/screen) the trainer puts
// on the projector or shares in Zoom/Teams. It only ever displays what Teach
// sends it over a BroadcastChannel, so nothing private (names, notes, plans)
// can reach it unless the trainer picks it.

// What the trainer picked…
export type ScreenSelection =
  | { kind: 'blank' }
  | { kind: 'join'; sessionId: string }
  | { kind: 'results'; sessionId: string }
  | { kind: 'doc'; materialId: string }   // or a recording's notes: notesDocId()

export interface DocContent {
  kind: 'doc'
  id: string   // the material's ID: the class screen keeps each one loaded by it
  title: string
  docType: 'pdf' | 'image' | 'markdown'
  url?: string
  markdown?: string
  keepLines?: boolean   // markdown: show single line breaks as typed
}

// …and what is actually shown. Results carry levels only, never names.
export type ScreenContent =
  | { kind: 'blank' }
  | { kind: 'join'; title: string; code: string; submitted: number }
  | { kind: 'results'; title: string; rows: number[][] }
  | DocContent

export type ScreenMessage =
  | { type: 'hello' }                                        // Teach → screen: anyone there?
  | { type: 'ready'; selection: ScreenSelection | null }     // screen → Teach
  | { type: 'closed' }                                       // screen → Teach
  | { type: 'show'; selection: ScreenSelection; content: ScreenContent }

export const classScreenChannel = (courseId: string) => `class-screen-${courseId}`

// What the browser can display itself. Word, PowerPoint etc. return null —
// they have to be opened in their own app.
export function viewableDoc(m: CourseMaterial): DocContent | null {
  if (m.kind === 'markdown') return { kind: 'doc', id: m.id, title: m.title, docType: 'markdown', markdown: m.markdown ?? '' }
  if (!m.url) return null
  const name = (m.fileName ?? '').toLowerCase()
  if (m.contentType === 'application/pdf' || name.endsWith('.pdf')) return { kind: 'doc', id: m.id, title: m.title, docType: 'pdf', url: m.url }
  if (/^image\/(png|jpe?g|gif|webp|svg)/.test(m.contentType ?? '') || /\.(png|jpe?g|gif|webp|svg)$/.test(name)) {
    return { kind: 'doc', id: m.id, title: m.title, docType: 'image', url: m.url }
  }
  return null
}

// A recording's teaching notes, shown like any other document. Titled by
// number: the class never sees the candidate's name unless the notes say it.
export const notesDocId = (testId: string) => `notes:${testId}`
export function notesDoc(t: Test): DocContent | null {
  if (!t.teachingNotes?.trim()) return null
  return { kind: 'doc', id: notesDocId(t.id), title: `${formatTestNumber(t.testId, t.category)} notes`, docType: 'markdown', markdown: t.teachingNotes, keepLines: true }
}

// Teach's side. `content` is what `selection` currently resolves to; null
// while its data is still loading, so a reload never flashes the wrong thing.
export function useClassScreen(
  courseId: string | undefined,
  selection: ScreenSelection | null,
  setSelection: (s: ScreenSelection) => void,
  content: ScreenContent | null,
) {
  const [isOpen, setIsOpen] = useState(false)
  const channelRef = useRef<BroadcastChannel | null>(null)
  const windowRef = useRef<Window | null>(null)
  const message = selection && content ? JSON.stringify({ type: 'show', selection, content } satisfies ScreenMessage) : null
  const latest = useRef({ selection, message })
  useEffect(() => { latest.current = { selection, message } })

  useEffect(() => {
    if (!courseId) return
    const channel = new BroadcastChannel(classScreenChannel(courseId))
    channelRef.current = channel
    channel.onmessage = (e: MessageEvent<ScreenMessage>) => {
      const msg = e.data
      if (msg.type === 'ready') {
        setIsOpen(true)
        // Back on this page with the screen still up: carry on with what it shows
        if (!latest.current.selection && msg.selection) setSelection(msg.selection)
        else if (latest.current.message) channel.postMessage(JSON.parse(latest.current.message))
      } else if (msg.type === 'closed') {
        setIsOpen(false)
        // Start blank next time rather than reopening on whatever was last up
        setSelection({ kind: 'blank' })
      } else if (msg.type === 'show') {
        // Same course open in another tab — follow it, so the two don't fight
        setSelection(msg.selection)
      }
    }
    channel.postMessage({ type: 'hello' } satisfies ScreenMessage)
    return () => { channel.close(); channelRef.current = null }
  }, [courseId, setSelection])

  useEffect(() => {
    if (message) channelRef.current?.postMessage(JSON.parse(message))
  }, [message])

  // Must run from a click, or the browser blocks the window
  const open = useCallback(() => {
    if (!courseId) return
    if (windowRef.current && !windowRef.current.closed) { windowRef.current.focus(); return }
    windowRef.current = window.open(`${window.location.origin}/ratersystem/courses/${courseId}/screen`, classScreenChannel(courseId), 'popup,width=1280,height=800')
    if (!windowRef.current) alert('The class screen was blocked — allow pop-ups for this site and try again.')
  }, [courseId])

  return { isOpen, open }
}
