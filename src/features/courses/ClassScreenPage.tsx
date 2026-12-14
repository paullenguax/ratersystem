import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { Eraser, Highlighter, Maximize, MousePointer2, ZoomIn, ZoomOut } from 'lucide-react'
import logo from '@/assets/lenguax-logo.png'
import { classScreenChannel, type DocContent, type ScreenContent, type ScreenMessage, type ScreenSelection } from '@/lib/classScreen'
import { levelColour, practiceUrl } from '@/lib/practice'
import { DIMENSIONS } from '@/features/scoring/IcaoSliders'
import { ClassScreenDoc } from './ClassScreenDoc'
import { Markable, type Mark } from './Markable'

const KEEP_LOADED = 8
const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3]

// What marks belong to. If the content itself changes (a note is edited, a
// new score arrives) they'd sit on the wrong thing, so that's a new key.
function markKey(c: ScreenContent): string | null {
  if (c.kind === 'doc') return `doc:${c.id}:${c.url ?? c.markdown}`
  if (c.kind === 'results') return `results:${c.title}:${JSON.stringify(c.rows)}`
  return null
}

// The window the class sees. Displays only what Teach sends — it loads
// nothing about the course itself.
export function ClassScreenPage() {
  const { courseId } = useParams<{ courseId: string }>()
  const [content, setContent] = useState<ScreenContent>({ kind: 'blank' })
  // Documents shown so far stay loaded (hidden), so flicking back to one is
  // instant and it's still on the same page — like switching browser tabs.
  // Never reordered: moving an iframe in the page would reload it.
  const [docs, setDocs] = useState<{ doc: DocContent; usedAt: number }[]>([])
  const [fullscreen, setFullscreen] = useState(false)
  const selection = useRef<ScreenSelection | null>(null)
  // The trainer's tools. Marks stay while the window is open, so a document
  // still has them when it's shown again.
  const [tool, setTool] = useState<'pointer' | 'highlight' | null>(null)
  const [marks, setMarks] = useState<Record<string, Mark[]>>({})
  const [zooms, setZooms] = useState<Record<string, number>>({})
  const key = markKey(content)
  const marking = (k: string | null, active: boolean) => ({
    marks: (k && marks[k]) || [],
    highlighting: active && tool === 'highlight',
    onChange: (next: Mark[]) => { if (k) setMarks(prev => ({ ...prev, [k]: next })) },
  })
  const zoomable = content.kind === 'doc' && content.docType !== 'markdown' ? content.id : null
  const zoom = (zoomable && zooms[zoomable]) || 1
  const stepZoom = (by: 1 | -1) => setZooms(prev => ({ ...prev, [zoomable!]: ZOOMS[ZOOMS.indexOf(zoom) + by] ?? zoom }))

  useEffect(() => {
    document.title = 'Class screen'
    const channel = new BroadcastChannel(classScreenChannel(courseId!))
    const ready = () => channel.postMessage({ type: 'ready', selection: selection.current } satisfies ScreenMessage)
    channel.onmessage = (e: MessageEvent<ScreenMessage>) => {
      if (e.data.type === 'hello') ready()
      else if (e.data.type === 'show') {
        const shown = e.data.content
        selection.current = e.data.selection
        setContent(shown)
        if (shown.kind === 'doc') {
          setDocs(prev => {
            const now = Date.now()
            const next = prev.some(d => d.doc.id === shown.id)
              ? prev.map(d => (d.doc.id === shown.id ? { doc: shown, usedAt: now } : d))
              : [...prev, { doc: shown, usedAt: now }]
            if (next.length <= KEEP_LOADED) return next
            const oldest = next.reduce((a, b) => (b.usedAt < a.usedAt ? b : a))
            return next.filter(d => d !== oldest)
          })
        }
      }
    }
    const onHide = () => channel.postMessage({ type: 'closed' } satisfies ScreenMessage)
    const onFullscreen = () => setFullscreen(!!document.fullscreenElement)
    window.addEventListener('pagehide', onHide)
    document.addEventListener('fullscreenchange', onFullscreen)
    ready()
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('fullscreenchange', onFullscreen)
      channel.close()
    }
  }, [courseId])

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-white text-foreground">
      {tool === 'pointer' && key && <PointerDot />}
      {content.kind === 'blank' && (
        <div className="h-full flex items-center justify-center"><img src={logo} alt="Lenguax" className="w-80 max-w-[60vw]" /></div>
      )}
      {content.kind === 'join' && <JoinView {...content} />}
      {content.kind === 'results' && (
        <div className="h-full overflow-auto">
          <Markable key={key} {...marking(key, true)} reflows className="min-h-full"><ResultsView {...content} /></Markable>
        </div>
      )}
      {docs.map(({ doc }) => {
        const visible = content.kind === 'doc' && content.id === doc.id
        return (
          <div key={doc.id} className={`absolute inset-0 bg-white ${visible ? '' : 'invisible pointer-events-none'}`} aria-hidden={!visible}>
            <ClassScreenDoc doc={doc} marking={marking(markKey(doc), visible)} zoom={zooms[doc.id] ?? 1} />
          </div>
        )
      })}
      {(key || !fullscreen) && (
        <div role="toolbar" aria-label="Class screen tools" className="fixed bottom-3 right-5 z-20 flex items-center gap-0.5 rounded-md border bg-white p-0.5 text-xs text-muted-foreground opacity-50 hover:opacity-100 focus-within:opacity-100">
          {key && (
            <>
              <ToolButton active={tool === 'pointer'} onClick={() => setTool(t => (t === 'pointer' ? null : 'pointer'))}><MousePointer2 className="size-3.5" /> Pointer</ToolButton>
              <ToolButton active={tool === 'highlight'} onClick={() => setTool(t => (t === 'highlight' ? null : 'highlight'))}><Highlighter className="size-3.5" /> Highlight</ToolButton>
              {!!marks[key]?.length && <ToolButton onClick={() => setMarks(prev => ({ ...prev, [key]: [] }))}><Eraser className="size-3.5" /> Clear</ToolButton>}
            </>
          )}
          {zoomable && (
            <>
              <ToolButton label="Zoom out" disabled={zoom === ZOOMS[0]} onClick={() => stepZoom(-1)}><ZoomOut className="size-3.5" /></ToolButton>
              <ToolButton label="Zoom in" disabled={zoom === ZOOMS[ZOOMS.length - 1]} onClick={() => stepZoom(1)}><ZoomIn className="size-3.5" /></ToolButton>
            </>
          )}
          {!fullscreen && <ToolButton onClick={() => document.documentElement.requestFullscreen()}><Maximize className="size-3.5" /> Full screen</ToolButton>}
        </div>
      )}
    </div>
  )
}

function ToolButton({ active, label, disabled, onClick, children }: { active?: boolean; label?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded px-2 py-1 disabled:opacity-40 ${active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
    >
      {children}
    </button>
  )
}

// A large dot that follows the mouse. Moved directly, not through React
// state, so it keeps up.
function PointerDot() {
  const dot = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const move = (e: PointerEvent) => {
      el.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      el.style.opacity = '1'
    }
    const leave = () => { el.style.opacity = '0' }
    window.addEventListener('pointermove', move)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [])
  return (
    <div ref={dot} data-testid="pointer" aria-hidden className="pointer-events-none fixed left-0 top-0 z-30 opacity-0">
      <div className="size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-red-600/70 shadow-md" />
    </div>
  )
}

function JoinView({ title, code, submitted }: Extract<ScreenContent, { kind: 'join' }>) {
  const url = practiceUrl(code)
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => { QRCode.toDataURL(url, { width: 640, margin: 1 }).then(setQr) }, [url])
  return (
    <div className="h-full flex flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-semibold">{title}</h1>
      {qr && <img src={qr} alt={`QR code for ${url}`} className="w-[min(45vh,60vw)]" />}
      <p className="text-3xl font-medium break-all">{url.replace(/^https?:\/\//, '')}</p>
      <p className="text-xl text-muted-foreground">
        {submitted === 0 ? 'Open the link, listen, then enter your scores' : `${submitted} ${submitted === 1 ? 'person has' : 'people have'} submitted scores`}
      </p>
    </div>
  )
}

function ResultsView({ title, rows }: Extract<ScreenContent, { kind: 'results' }>) {
  const averages = rows.length > 1 ? rows[0].map((_, i) => (rows.reduce((sum, r) => sum + r[i], 0) / rows.length).toFixed(1)) : null
  return (
    <div className="p-8 space-y-4">
      <h1 className="text-3xl font-semibold">{title}</h1>
      {rows.length === 0 ? <p className="text-xl text-muted-foreground">No scores yet</p> : (
        <table className="w-full text-xl">
          <thead>
            <tr className="border-b-2 text-base">
              <th className="text-left py-2 font-medium">Rater</th>
              {DIMENSIONS.map(d => <th key={d.key} className="py-2 font-medium">{d.label}</th>)}
              <th className="py-2 font-medium">Overall</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b">
                <td className="py-2 text-muted-foreground tabular-nums">{i + 1}</td>
                {r.map((n, j) => (
                  <td key={j} className="py-2 text-center">
                    <span className={`inline-block font-bold px-3 py-0.5 rounded border ${levelColour(n)}`}>{n}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {averages && (
            <tfoot>
              <tr className="font-semibold">
                <td className="py-3">Average</td>
                {averages.map((a, i) => <td key={i} className="py-3 text-center tabular-nums">{a}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </div>
  )
}
