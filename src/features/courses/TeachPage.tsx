import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteField, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChevronLeft, Play, Pause, FileText, NotebookPen, ExternalLink, Printer, Users, MessageSquareText, ListChecks, Presentation, Radio, Download, X, MonitorUp, Copy, Check } from 'lucide-react'
import { db } from '@/lib/firebase'
import type { Course, CourseMaterial, Test } from '@/types'
import { courseDayNumbers, fetchCourses, recordingDay } from '@/lib/courses'
import { fetchMaterials, materialDays, materialsForCourse } from '@/lib/courseMaterials'
import { formatTestNumber } from '@/lib/testNumber'
import { printDocument } from '@/lib/printDocument'
import { closePracticeSession, createPracticeSession, nextRecordingOnSameLink, practiceUrl } from '@/lib/practice'
import { notesDoc, notesDocId, useClassScreen, viewableDoc, type DocContent, type ScreenContent, type ScreenSelection } from '@/lib/classScreen'
import { downloadDay } from '@/lib/downloadDay'
import { useAuth } from '@/context/AuthContext'
import { fetchAllTests, formatDateRange } from './CoursesPage'
import { TeachingNotesView, SessionPlanView, recordingRefsInOrder, type PlanRecording } from './TeachingNotes'
import { useCurrentPersonName } from './MaterialsSection'
import { DocViewer } from './DocViewer'
import { PracticePanel, anonymousRows, useCoursePractice } from './PracticePanel'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'

const SPEEDS = [0.75, 1, 1.25, 1.5]
// Tab keys: '1'…'5' (course days — 3 for refreshers), 'extra' (recordings
// with no day: added for this run, or not yet given a day in their RC set)
type Tab = string

export function TeachPage() {
  const { courseId } = useParams<{ courseId: string }>()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const audioRef = useRef<HTMLAudioElement>(null)
  const [nowPlaying, setNowPlaying] = useState<Test | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const myName = useCurrentPersonName()
  // Which recordings have their teaching notes open, and which one is being edited
  const [openNotes, setOpenNotes] = useState<Set<string>>(new Set())
  const [editingNotes, setEditingNotes] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)

  const { data: courses = [], isLoading } = useQuery({ queryKey: ['courses'], queryFn: fetchCourses })
  const { data: tests = [], isLoading: testsLoading } = useQuery({ queryKey: ['tests'], queryFn: fetchAllTests })
  const { data: materials = [], isLoading: materialsLoading } = useQuery({ queryKey: ['course-materials'], queryFn: fetchMaterials })

  const { user } = useAuth()
  const practice = useCoursePractice(courseId)
  const [startingPractice, setStartingPractice] = useState(false)
  // A session is live and the trainer wants to practise another recording
  const [pendingPractice, setPendingPractice] = useState<Test | null>(null)
  const [openDocId, setOpenDocId] = useState<string | null>(null)
  const [download, setDownload] = useState<string | null>(null)

  // What the class sees. Null until something is picked, so coming back to
  // this page picks up whatever the class screen is already showing.
  const [selection, setSelectionState] = useState<ScreenSelection | null>(null)
  // Documents shown this session, as one-click buttons in the bar: the
  // trainer's "tabs". Kept for the browser session, so a reload keeps them.
  const stripKey = `class-screen-strip-${courseId}`
  const [onScreen, setOnScreen] = useState<string[]>(() => JSON.parse(sessionStorage.getItem(stripKey) ?? '[]'))
  useEffect(() => { sessionStorage.setItem(stripKey, JSON.stringify(onScreen)) }, [stripKey, onScreen])
  // Anything put on the class screen (from here or another Teach tab) joins the bar
  const setSelection = useCallback((s: ScreenSelection) => {
    setSelectionState(s)
    if (s.kind === 'doc') setOnScreen(prev => (prev.includes(s.materialId) ? prev : [...prev, s.materialId]))
  }, [])
  // A course document, or a recording's teaching notes, by its class screen ID
  const docById = (id: string): DocContent | null => {
    const t = tests.find(x => notesDocId(x.id) === id)
    if (t) return notesDoc(t)
    const m = materials.find(x => x.id === id)
    return m ? viewableDoc(m) : null
  }
  const screenContent = ((): ScreenContent | null => {
    if (!selection) return null
    if (selection.kind === 'doc') {
      if (materialsLoading || testsLoading) return null
      return docById(selection.materialId) ?? { kind: 'blank' }
    }
    if (selection.kind === 'blank') return selection
    // Just started: the live session may take a moment to come through
    if (!practice.sessionLoaded || startingPractice) return null
    if (practice.session?.id !== selection.sessionId) return { kind: 'blank' }
    const { title, code } = practice.session
    if (selection.kind === 'join') return { kind: 'join', title, code, submitted: practice.scores?.length ?? 0 }
    return practice.scores && { kind: 'results', title, rows: anonymousRows(practice.scores) }
  })()
  const classScreen = useClassScreen(courseId, selection, setSelection, screenContent)
  // Showing something opens the class screen if it isn't up yet
  function showToClass(s: ScreenSelection) {
    setSelection(s)
    if (!classScreen.isOpen) classScreen.open()
  }
  function removeFromStrip(id: string) {
    setOnScreen(prev => prev.filter(x => x !== id))
    if (selection?.kind === 'doc' && selection.materialId === id) setSelection({ kind: 'blank' })
  }

  // The sticky bar's height (it wraps when there are many documents), so the
  // document panel can sit just below it
  const [barHeight, setBarHeight] = useState(48)
  const barRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(() => setBarHeight(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const course = courses.find(c => c.id === courseId)
  const testById = useMemo(() => new Map(tests.map(t => [t.id, t])), [tests])
  const courseTests = (course?.testDocIds ?? []).map(id => testById.get(id)).filter((t): t is Test => !!t)

  const tabs: { key: Tab; label: string; tests: Test[] }[] = !course ? [] : [
    ...courseDayNumbers(course.kind).map(d => ({ key: String(d), label: `Day ${d}`, tests: courseTests.filter(t => recordingDay(t, course) === d) })),
    {
      key: 'extra',
      label: course.kind === 'rater' ? 'Added for this run' : 'No day',
      tests: courseTests.filter(t => recordingDay(t, course) === null),
    },
  ].filter(t => t.key !== 'extra' || t.tests.length > 0)
  const tab = tabs.find(t => t.key === params.get('day')) ?? tabs[0]

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!course || !tab) return <p className="text-sm text-muted-foreground">Course not found. <Link to="/courses" className="underline">Back to Courses</Link></p>

  const played = course.playedAt ?? {}
  const playedCount = (ts: Test[]) => ts.filter(t => played[t.id]).length

  async function setPlayed(testId: string, value: boolean) {
    await updateDoc(doc(db, 'courses', course!.id), { [`playedAt.${testId}`]: value ? serverTimestamp() : deleteField() })
    queryClient.invalidateQueries({ queryKey: ['courses'] })
  }

  async function resetTab() {
    if (!confirm(`Untick all ${tab.label.toLowerCase()} audio?`)) return
    const patch: Record<string, unknown> = {}
    tab.tests.forEach(t => { patch[`playedAt.${t.id}`] = deleteField() })
    await updateDoc(doc(db, 'courses', course!.id), patch)
    queryClient.invalidateQueries({ queryKey: ['courses'] })
  }

  function toggleNotes(id: string) {
    setOpenNotes(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function saveNotes(t: Test) {
    setSavingNotes(true)
    try {
      await updateDoc(doc(db, 'test_bank', t.id), {
        teachingNotes: draft,
        teachingNotesUpdatedBy: myName,
        teachingNotesUpdatedAt: serverTimestamp(),
      })
      await queryClient.invalidateQueries({ queryKey: ['tests'] })
      setEditingNotes(null)
    } finally {
      setSavingNotes(false)
    }
  }

  // Jump to a teaching-note timestamp, loading that recording first if needed
  function seek(t: Test, seconds: number) {
    const el = audioRef.current
    if (!el) return
    if (nowPlaying?.id !== t.id) {
      setNowPlaying(t)
      el.src = t.recordingUrl
      el.addEventListener('loadedmetadata', () => { el.currentTime = seconds; el.play() }, { once: true })
      return
    }
    el.currentTime = seconds
    el.play()
  }

  function playToggle(t: Test) {
    const el = audioRef.current
    if (!el) return
    if (nowPlaying?.id === t.id) {
      if (el.paused) el.play(); else el.pause()
      return
    }
    setNowPlaying(t)
    el.src = t.recordingUrl
    el.playbackRate = speed
    el.play()
  }

  function startPractice(t: Test) {
    if (practice.session) setPendingPractice(t)
    else runPractice(t, 'new')
  }

  async function runPractice(t: Test, link: 'same' | 'new') {
    if (!user) return
    setPendingPractice(null)
    const live = practice.session
    // Participants see this: the number, not the candidate's name
    const title = `Practice: ${formatTestNumber(t.testId, t.category)}`
    setStartingPractice(true)
    try {
      if (live && link === 'same') {
        await nextRecordingOnSameLink(live, t, title)
        setSelection({ kind: 'join', sessionId: live.id })
        return
      }
      if (live) await closePracticeSession(live.id)
      const s = await createPracticeSession({ title, trainerId: user.uid, trainerName: myName, test: t, courseId: course!.id })
      setSelection({ kind: 'join', sessionId: s.id })
    } catch (err) {
      console.error('TeachPage: could not start practice session', err)
      alert('Couldn’t start the practice session. Check your connection and try again.')
    } finally {
      setStartingPractice(false)
    }
  }

  // This day's materials first, then the ones for the whole course
  const allMaterials = materialsForCourse(materials, course)
  const dayNumber = Number(tab.key)
  const dayMaterials = dayNumber ? allMaterials.filter(m => materialDays(m, course).includes(dayNumber)) : []
  const generalMaterials = allMaterials.filter(m => materialDays(m, course).includes(null))
  // Every General document, folded at the bottom — minus any already shown above
  const shownIds = new Set([...dayMaterials, ...generalMaterials].map(m => m.id))
  const libraryDocs = materials.filter(m => m.scope === 'library' && !shownIds.has(m.id))

  // Session plans placed on this tab show open at the top instead of in the
  // materials lists. Their "T12" references can be any recording in the run.
  const isPlan = (m: CourseMaterial) => m.kind === 'markdown' && !!m.isSessionPlan
  const plans = [...dayMaterials, ...generalMaterials].filter(isPlan)
  const planRecordings = new Map<number, PlanRecording>(
    courseTests
      .filter(t => t.category === 'training' && t.testId != null)
      .map(t => [t.testId!, { id: t.id, label: formatTestNumber(t.testId, t.category), name: t.candidateName }]),
  )
  // The tab's checklist follows the order the plans mention recordings in;
  // anything not mentioned keeps its place after them.
  const planOrder = plans.flatMap(m => recordingRefsInOrder(m.markdown ?? ''))
  const rank = (t: Test) => {
    const i = t.testId != null ? planOrder.indexOf(t.testId) : -1
    return i < 0 ? Number.MAX_SAFE_INTEGER : i
  }
  const orderedTests = tab.tests
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(x => x.t)
  const playedIds = new Set(Object.keys(played))
  const practiceTest = practice.session?.testDocId ? testById.get(practice.session.testDocId) : undefined
  const openDoc = openDocId ? materials.find(m => m.id === openDocId) : undefined
  const openDocContent = openDoc ? viewableDoc(openDoc) : null
  const shownDocId = classScreen.isOpen && selection?.kind === 'doc' ? selection.materialId : null
  const showing = (s: ScreenSelection) => classScreen.isOpen && !!selection && JSON.stringify(selection) === JSON.stringify(s)
  const stripDocs = onScreen.map(docById).filter((d): d is DocContent => !!d)
  const docActions: DocActions = {
    openId: openDocId,
    shownId: shownDocId,
    onOpen: m => setOpenDocId(m.id),
    onShow: id => (shownDocId === id ? setSelection({ kind: 'blank' }) : showToClass({ kind: 'doc', materialId: id })),
  }

  // Training audio only: nothing from another pool should leave the app
  const downloadTests = orderedTests.filter(t => t.category === 'training')
  const downloadMaterials = [...dayMaterials, ...generalMaterials.filter(m => !dayMaterials.includes(m))]
  async function handleDownload() {
    setDownload('Preparing…')
    try {
      const failed = await downloadDay({
        zipName: `${course!.name} - ${tab.label}`,
        tests: downloadTests,
        materials: downloadMaterials,
        onProgress: (done, total) => setDownload(`${done} of ${total}…`),
      })
      if (failed.length) alert(`These couldn’t be downloaded:\n\n${failed.join('\n')}`)
    } catch (err) {
      console.error('TeachPage: download failed', err)
      alert('The download failed. Please try again.')
    } finally {
      setDownload(null)
    }
  }

  const playById = (id: string) => { const t = testById.get(id); if (t) playToggle(t) }

  return (
    <div className="space-y-4">
      {pendingPractice && practice.session && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setPendingPractice(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="next-practice" className="w-full max-w-md rounded-lg bg-background p-5 shadow-lg space-y-4" onClick={e => e.stopPropagation()}>
            <h2 id="next-practice" className="text-lg font-semibold">
              Practise {formatTestNumber(pendingPractice.testId, pendingPractice.category)} next
            </h2>
            <p className="text-sm text-muted-foreground">“{practice.session.title}” is live with {practice.scores?.length ?? 0} scores. Its scores are kept either way.</p>
            <div className="space-y-2">
              <Button className="w-full h-auto py-2 flex-col items-start" onClick={() => runPractice(pendingPractice, 'same')}>
                <span>Keep the same link</span>
                <span className="text-xs font-normal opacity-80">Everyone’s page moves on to the new recording. Nobody needs to rejoin.</span>
              </Button>
              <Button variant="outline" className="w-full h-auto py-2 flex-col items-start" onClick={() => runPractice(pendingPractice, 'new')}>
                <span>New link</span>
                <span className="text-xs font-normal text-muted-foreground">Closes the current session. Everyone joins again with a new code.</span>
              </Button>
              <Button variant="ghost" className="w-full" onClick={() => setPendingPractice(null)}>Cancel</Button>
            </div>
          </div>
        </div>
      )}
      <div className="space-y-1">
        <Link to={`/courses/${course.id}`} className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> {course.name}
        </Link>
        <h1 className="text-2xl font-semibold">Teach: {course.name}</h1>
        <p className="text-sm text-muted-foreground">{formatDateRange(course)} · {course.attendees?.length ?? 0} students · {playedCount(courseTests)} of {courseTests.length} recordings played</p>
      </div>

      {tabs.length > 1 && (
        <div className="flex gap-1 flex-wrap border-b" role="tablist">
          {tabs.map(t => (
            <button
              key={t.key}
              role="tab"
              aria-selected={t.key === tab.key}
              onClick={() => setParams({ day: t.key }, { replace: true })}
              className={`px-3 py-2 text-sm -mb-px border-b-2 ${t.key === tab.key ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {t.label}
              {t.tests.length > 0 && (
                <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{playedCount(t.tests)}/{t.tests.length}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <div ref={barRef} className="sticky -top-6 z-10 rounded-md border bg-background shadow-sm">
      {/* Class screen — always in reach: what the class sees, one click to
          switch, and Blank */}
      <div className="flex items-center gap-1.5 flex-wrap px-3 py-2 text-sm" role="toolbar" aria-label="Class screen">
        <MonitorUp className={`size-4 mr-1 ${classScreen.isOpen ? 'text-green-700' : 'text-muted-foreground'}`} aria-hidden />
        {!classScreen.isOpen && (
          <Button size="sm" variant="outline" onClick={classScreen.open}>Open class screen</Button>
        )}
        <StripButton active={classScreen.isOpen && (!selection || screenContent?.kind === 'blank')} onClick={() => showToClass({ kind: 'blank' })}>Blank</StripButton>
        {practice.session && (
          <>
            <StripButton active={showing({ kind: 'join', sessionId: practice.session.id })} onClick={() => showToClass({ kind: 'join', sessionId: practice.session!.id })}>Join link</StripButton>
            <StripButton active={showing({ kind: 'results', sessionId: practice.session.id })} onClick={() => showToClass({ kind: 'results', sessionId: practice.session!.id })}>Results</StripButton>
            <CopyLinkButton url={practiceUrl(practice.session.code)} />
          </>
        )}
        {stripDocs.length > 0 && <span className="mx-1 h-5 border-l" aria-hidden />}
        {stripDocs.map(m => (
          <StripButton key={m.id} active={showing({ kind: 'doc', materialId: m.id })} onClick={() => showToClass({ kind: 'doc', materialId: m.id })} onRemove={() => removeFromStrip(m.id)}>
            {m.title}
          </StripButton>
        ))}
        {stripDocs.length === 0 && <span className="text-xs text-muted-foreground ml-1">Documents you show to the class collect here for one-click switching.</span>}
      </div>

      {/* Player — one recording at a time, played to the room */}
      <div className={`border-t p-3 space-y-2 ${nowPlaying ? '' : 'hidden'}`}>
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <span className="font-medium">
            {nowPlaying && <>{formatTestNumber(nowPlaying.testId, nowPlaying.category)} — {nowPlaying.candidateName}</>}
          </span>
          <span className="text-muted-foreground">{nowPlaying?.testType}</span>
          <div className="ml-auto flex gap-1" aria-label="Playback speed">
            {SPEEDS.map(s => (
              <button
                key={s}
                onClick={() => { setSpeed(s); if (audioRef.current) audioRef.current.playbackRate = s }}
                className={`px-2 py-0.5 rounded border text-xs ${speed === s ? 'bg-primary text-primary-foreground border-primary' : 'border-input'}`}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>
        <audio
          ref={audioRef}
          controls
          className="w-full"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onLoadedMetadata={() => { if (audioRef.current) audioRef.current.playbackRate = speed }}
          // Ticks the recording off once it has played to the end
          onEnded={() => { setIsPlaying(false); if (nowPlaying && !played[nowPlaying.id]) setPlayed(nowPlaying.id, true) }}
        />
      </div>
      </div>

      <div className={`grid gap-6 ${openDocContent ? 'lg:grid-cols-2' : 'lg:grid-cols-[minmax(0,1fr)_18rem]'}`}>
        <div className="space-y-6 min-w-0">
          {practice.session && (
            <PracticePanel
              key={practice.session.id}
              session={practice.session}
              scores={practice.scores}
              scoresError={practice.scoresError}
              isPlaying={isPlaying && !!practiceTest && nowPlaying?.id === practiceTest.id}
              onPlay={practiceTest && (() => playToggle(practiceTest))}
              showing={classScreen.isOpen && (screenContent?.kind === 'join' || screenContent?.kind === 'results') ? screenContent.kind : null}
              onShow={kind => showToClass({ kind, sessionId: practice.session!.id })}
            />
          )}
          {plans.map(plan => (
            <section key={plan.id} className="rounded-md border-2 border-primary/30 bg-primary/[0.03] px-4 py-3 space-y-2">
              <div className="flex items-center gap-2">
                <ListChecks className="size-4 text-primary" />
                <h2 className="text-lg font-semibold flex-1">{plan.title}</h2>
                <Link to={`/courses/materials/${plan.id}`} state={{ returnTo: `/courses/${course.id}/teach?day=${tab.key}` }} className="text-xs text-muted-foreground hover:underline">Edit</Link>
              </div>
              <SessionPlanView
                markdown={plan.markdown ?? ''}
                recordings={planRecordings}
                playedIds={playedIds}
                currentId={nowPlaying?.id ?? null}
                onPlay={playById}
              />
            </section>
          ))}

          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">
                {tab.key === 'extra' ? `Audio — ${tab.label.toLowerCase()}` : `${tab.label} audio`}
                <span className="text-muted-foreground font-normal text-base ml-2 tabular-nums">{playedCount(tab.tests)} of {tab.tests.length} played</span>
              </h2>
              <div className="flex gap-1">
                {playedCount(tab.tests) > 0 && <Button size="sm" variant="ghost" onClick={resetTab}>Untick all</Button>}
                {downloadTests.length + downloadMaterials.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={handleDownload} disabled={!!download} title={`Audio and documents for ${tab.label}, as a zip`}>
                    <Download className="size-3.5 mr-1.5" /> {download ?? 'Download all'}
                  </Button>
                )}
              </div>
            </div>
            {tab.tests.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No recordings for {tab.label.toLowerCase()} — {course.kind === 'rater'
                  ? 'tag them in Test Bank and use “Update from set” on the course page.'
                  : `give the RC${course.number ?? '?'} recordings a day on the course page or in Test Bank.`}
              </p>
            ) : (
              <ul className="rounded-md border divide-y">
                {orderedTests.map(t => {
                  const isCurrent = nowPlaying?.id === t.id
                  const when = played[t.id]?.toDate?.()
                  const hasNotes = !!t.teachingNotes?.trim()
                  const notesOpen = openNotes.has(t.id)
                  return (
                    <li key={t.id} className={isCurrent ? 'bg-primary/5' : ''}>
                      <div className="flex items-center gap-3 px-3 py-2">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={!!played[t.id]}
                          onChange={e => setPlayed(t.id, e.target.checked)}
                          aria-label={`Played ${t.candidateName}`}
                        />
                        <Button variant={isCurrent && isPlaying ? 'default' : 'outline'} size="icon" className="size-8 shrink-0" onClick={() => playToggle(t)} aria-label={isCurrent && isPlaying ? 'Pause' : 'Play'}>
                          {isCurrent && isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                        </Button>
                        <span className="font-mono text-xs text-muted-foreground w-10 shrink-0">{formatTestNumber(t.testId, t.category)}</span>
                        <span className={`flex-1 min-w-0 truncate text-sm ${played[t.id] ? 'text-muted-foreground line-through decoration-1' : ''}`}>{t.candidateName}</span>
                        <Badge variant="outline" className="hidden sm:inline-flex">{t.testType}</Badge>
                        <span className="text-xs text-muted-foreground w-12 text-right hidden sm:inline">
                          {when ? when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
                        </span>
                        {t.category === 'training' && (
                          <Button
                            variant={practiceTest?.id === t.id ? 'secondary' : 'ghost'}
                            size="sm"
                            className="shrink-0"
                            onClick={() => startPractice(t)}
                            disabled={startingPractice || practiceTest?.id === t.id}
                            aria-label={`Practice session on ${t.candidateName}`}
                            title="Start a practice session: everyone scores this recording"
                          >
                            <Radio className="size-3.5 mr-1" /> {practiceTest?.id === t.id ? 'Live' : 'Practice'}
                          </Button>
                        )}
                        <Button
                          variant={notesOpen ? 'secondary' : 'ghost'}
                          size="icon"
                          className={`size-8 shrink-0 ${hasNotes ? 'text-primary' : 'text-muted-foreground/50'}`}
                          onClick={() => toggleNotes(t.id)}
                          aria-expanded={notesOpen}
                          aria-label={hasNotes ? `Teaching notes for ${t.candidateName}` : `Add teaching notes for ${t.candidateName}`}
                          title={hasNotes ? 'Teaching notes' : 'No teaching notes yet — click to add'}
                        >
                          <MessageSquareText className="size-4" />
                        </Button>
                      </div>
                      {notesOpen && (
                        <div className="px-3 pb-3 pl-[4.75rem]">
                          {editingNotes === t.id ? (
                            <div className="space-y-2">
                              <Textarea
                                value={draft}
                                onChange={e => setDraft(e.target.value)}
                                rows={6}
                                autoFocus
                                className="font-mono text-xs"
                                placeholder={'What to point out to the class, e.g.\n0:42 — listen for the readback error\n- **Fluency**: long pauses before numbers'}
                              />
                              <div className="flex items-center gap-2">
                                <Button size="sm" onClick={() => saveNotes(t)} disabled={savingNotes}>{savingNotes ? 'Saving…' : 'Save notes'}</Button>
                                <Button size="sm" variant="ghost" onClick={() => setEditingNotes(null)}>Cancel</Button>
                                <span className="text-xs text-muted-foreground">Shared by every course that plays this recording. m:ss timestamps become jump buttons.</span>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-md border bg-muted/30 px-3 py-2 space-y-1">
                              {hasNotes
                                ? <TeachingNotesView markdown={t.teachingNotes!} onSeek={sec => seek(t, sec)} />
                                : <p className="text-sm text-muted-foreground">No teaching notes for this recording yet.</p>}
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <button type="button" className="underline hover:text-foreground" onClick={() => { setDraft(t.teachingNotes ?? ''); setEditingNotes(t.id) }}>
                                  {hasNotes ? 'Edit' : 'Add notes'}
                                </button>
                                {t.teachingNotesUpdatedBy && <span>· last edited by {t.teachingNotesUpdatedBy}</span>}
                                {hasNotes && <span className="ml-auto"><ShowButton id={notesDocId(t.id)} actions={docActions} /></span>}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {dayMaterials.some(m => !isPlan(m)) && <MaterialsList title={`${tab.label} materials`} items={dayMaterials.filter(m => !isPlan(m))} courseName={course.name} actions={docActions} />}
          <MaterialsList title="Whole-course materials" items={generalMaterials.filter(m => !isPlan(m))} courseName={course.name} actions={docActions} emptyHint />
          {libraryDocs.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer text-lg font-semibold">
                General documents <span className="text-muted-foreground font-normal text-base">({libraryDocs.length})</span>
              </summary>
              <div className="pt-2">
                <MaterialsList title="" items={libraryDocs} courseName={course.name} actions={docActions} />
              </div>
            </details>
          )}
        </div>

        <aside className="space-y-6 min-w-0">
          {openDoc && openDocContent && (
            <section aria-label="Document" className="sticky flex flex-col rounded-md border bg-background overflow-hidden" style={{ top: barHeight - 12, height: `calc(100vh - ${barHeight + 84}px)` }}>
              <div className="flex items-center gap-1 border-b px-3 py-1.5 text-sm">
                <span className="flex-1 min-w-0 truncate font-medium">{openDoc.title}</span>
                <ShowButton id={openDoc.id} actions={docActions} />
                {openDoc.url && (
                  <Button variant="ghost" size="icon" className="size-8" nativeButton={false} render={<Link to={`/courses/materials/${openDoc.id}/view`} target="_blank" rel="noopener" aria-label="Open in a new tab" title="Open in a new tab" />}>
                    <ExternalLink className="size-4" />
                  </Button>
                )}
                <Button variant="ghost" size="icon" className="size-8" onClick={() => setOpenDocId(null)} aria-label="Close document"><X className="size-4" /></Button>
              </div>
              <div className="flex-1 min-h-0"><DocViewer doc={openDocContent} /></div>
            </section>
          )}
          <div className="space-y-2">
          <h2 className="text-lg font-semibold flex items-center gap-2"><Users className="size-4" /> Students <span className="text-muted-foreground font-normal text-base">({course.attendees?.length ?? 0})</span></h2>
          {(course.attendees ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No students yet — add them on the <Link to={`/courses/${course.id}`} className="underline">course page</Link>.</p>
          ) : (
            <ol className="rounded-md border divide-y text-sm">
              {course.attendees.map((a, i) => (
                <li key={i} className="px-3 py-1.5 flex gap-2">
                  <span className="text-muted-foreground tabular-nums w-5 text-right">{i + 1}</span>
                  <span>{a.name}</span>
                </li>
              ))}
            </ol>
          )}
          </div>
        </aside>
      </div>
    </div>
  )
}

// A button in the class screen bar: filled while it's what the class sees
// Copies the practice link for pasting into the meeting chat, for people
// scoring on a laptop rather than a phone
function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${url} to paste into the chat`}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      {copied ? <Check className="size-3.5 text-green-700" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy link for chat'}
    </button>
  )
}

function StripButton({ active, onClick, onRemove, children }: { active: boolean; onClick: () => void; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-md border text-xs ${active ? 'bg-primary text-primary-foreground border-primary' : 'border-input hover:bg-muted'}`}>
      <button type="button" aria-pressed={active} onClick={onClick} className="px-2 py-1 max-w-48 truncate" title={typeof children === 'string' ? children : undefined}>
        {children}
      </button>
      {onRemove && (
        <button type="button" onClick={onRemove} className="pr-1.5 pl-0.5 py-1 opacity-60 hover:opacity-100" aria-label={`Remove ${children} from the bar`}>
          <X className="size-3" />
        </button>
      )}
    </span>
  )
}

interface DocActions {
  openId: string | null
  shownId: string | null
  onOpen: (m: CourseMaterial) => void
  onShow: (id: string) => void
}

function ShowButton({ id, actions }: { id: string; actions: DocActions }) {
  const shown = actions.shownId === id
  return (
    <Button
      type="button"
      size="sm"
      variant={shown ? 'secondary' : 'ghost'}
      aria-pressed={shown}
      className="h-7 shrink-0 text-xs"
      // Also used inside a <summary>, where a click would fold the note
      onClick={e => { e.preventDefault(); actions.onShow(id) }}
    >
      <Presentation className="size-3.5 mr-1" /> {shown ? 'On class screen' : 'Show to class'}
    </Button>
  )
}

function MaterialsList({ title, items, courseName, actions, emptyHint }: {
  title: string
  items: CourseMaterial[]
  courseName: Course['name']
  actions: DocActions
  emptyHint?: boolean
}) {
  return (
    <section className="space-y-2">
      {title && <h2 className="text-lg font-semibold">{title}</h2>}
      {items.length === 0 ? (
        emptyHint ? <p className="text-sm text-muted-foreground">No materials — add them on the course page or under Materials &amp; documents.</p> : null
      ) : (
        <ul className="space-y-2">
          {items.map(m => m.kind === 'markdown' ? (
            <NoteItem key={m.id} note={m} courseName={courseName} actions={actions} />
          ) : (
            <li key={m.id} className={`rounded-md border px-3 py-2 text-sm ${actions.openId === m.id ? 'border-primary bg-primary/5' : ''}`}>
              {viewableDoc(m) ? (
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => actions.onOpen(m)} className="flex flex-1 min-w-0 items-center gap-2 text-left hover:underline">
                    <FileText className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate">{m.title}</span>
                  </button>
                  <ShowButton id={m.id} actions={actions} />
                </div>
              ) : <a href={m.url ?? undefined} target="_blank" rel="noopener" className="flex items-center gap-2 hover:underline">
                <FileText className="size-4 text-muted-foreground" /> {m.title} <ExternalLink className="size-3 text-muted-foreground" />
              </a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Notes open in place, already formatted, so a trainer can read from them mid-session
function NoteItem({ note, courseName, actions }: { note: CourseMaterial; courseName: string; actions: DocActions }) {
  const bodyRef = useRef<HTMLDivElement>(null)
  return (
    <li className="rounded-md border">
      <details>
        <summary className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer">
          <NotebookPen className="size-4 text-muted-foreground" />
          <span className="flex-1">{note.title}</span>
          <ShowButton id={note.id} actions={actions} />
          <Link to={`/courses/materials/${note.id}`} className="text-xs text-muted-foreground hover:underline" onClick={e => e.stopPropagation()}>Edit</Link>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            aria-label={`Print ${note.title}`}
            onClick={e => {
              e.preventDefault()
              if (bodyRef.current) printDocument({ title: note.title, html: bodyRef.current.innerHTML, subtitle: courseName })
            }}
          >
            <Printer className="size-3.5" />
          </button>
        </summary>
        <div ref={bodyRef} className="manual-prose border-t px-4 py-3">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.markdown ?? ''}</ReactMarkdown>
        </div>
      </details>
    </li>
  )
}
