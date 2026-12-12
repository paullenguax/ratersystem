import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { Maximize } from 'lucide-react'
import logo from '@/assets/lenguax-logo.png'
import { classScreenChannel, type ScreenContent, type ScreenMessage, type ScreenSelection } from '@/lib/classScreen'
import { levelColour, practiceUrl } from '@/lib/practice'
import { DIMENSIONS } from '@/features/scoring/IcaoSliders'
import { DocViewer } from './DocViewer'

// The window the class sees. Displays only what Teach sends — it loads
// nothing about the course itself.
export function ClassScreenPage() {
  const { courseId } = useParams<{ courseId: string }>()
  const [content, setContent] = useState<ScreenContent>({ kind: 'blank' })
  const [fullscreen, setFullscreen] = useState(false)
  const selection = useRef<ScreenSelection | null>(null)

  useEffect(() => {
    document.title = 'Class screen'
    const channel = new BroadcastChannel(classScreenChannel(courseId!))
    const ready = () => channel.postMessage({ type: 'ready', selection: selection.current } satisfies ScreenMessage)
    channel.onmessage = (e: MessageEvent<ScreenMessage>) => {
      if (e.data.type === 'hello') ready()
      else if (e.data.type === 'show') {
        selection.current = e.data.selection
        setContent(e.data.content)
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
    <div className="h-screen w-screen overflow-hidden bg-white text-foreground">
      {content.kind === 'blank' && (
        <div className="h-full flex items-center justify-center"><img src={logo} alt="Lenguax" className="w-80 max-w-[60vw]" /></div>
      )}
      {content.kind === 'join' && <JoinView {...content} />}
      {content.kind === 'results' && <ResultsView {...content} />}
      {content.kind === 'doc' && <DocViewer doc={content} presenting />}
      {!fullscreen && content.kind !== 'doc' && (
        <button
          type="button"
          onClick={() => document.documentElement.requestFullscreen()}
          className="fixed bottom-3 right-3 flex items-center gap-1.5 rounded-md border bg-white px-2 py-1 text-xs text-muted-foreground opacity-50 hover:opacity-100"
        >
          <Maximize className="size-3.5" /> Full screen
        </button>
      )}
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
    <div className="h-full overflow-auto p-8 space-y-4">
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
