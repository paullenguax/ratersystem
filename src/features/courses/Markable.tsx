import { useEffect, useRef, useState } from 'react'

// A highlighted box, as fractions of the content it's drawn on
export interface Mark { x: number; y: number; w: number; h: number }

export interface Marking {
  marks: Mark[]
  highlighting: boolean
  onChange: (marks: Mark[]) => void
}

// Content the trainer can highlight: drag across it to mark it, click a mark
// to remove it. Marks sit on the content, so they scroll with it. `reflows`
// is for text that wraps differently when the window changes size: its marks
// would end up on the wrong words, so they're dropped.
export function Markable({ marks, highlighting, onChange, reflows, className, style, children }: Marking & {
  reflows?: boolean
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}) {
  const layer = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<(Mark & { startX: number; startY: number }) | null>(null)

  const latest = useRef({ marks, onChange })
  useEffect(() => { latest.current = { marks, onChange } })
  useEffect(() => {
    if (!reflows) return
    let width = 0
    const ro = new ResizeObserver(([e]) => {
      const now = Math.round(e.contentRect.width)
      // 0 while hidden
      if (width && now && now !== width && latest.current.marks.length) latest.current.onChange([])
      if (now) width = now
    })
    ro.observe(layer.current!)
    return () => ro.disconnect()
  }, [reflows])

  function at(e: React.PointerEvent) {
    const r = layer.current!.getBoundingClientRect()
    const clamp = (n: number) => Math.min(1, Math.max(0, n))
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
  }

  function finish(e: React.PointerEvent) {
    if (!draft) return
    setDraft(null)
    const r = layer.current!.getBoundingClientRect()
    if (draft.w * r.width >= 6 && draft.h * r.height >= 6) {
      const { x, y, w, h } = draft
      onChange([...marks, { x, y, w, h }])
      return
    }
    // A click, not a drag
    const p = at(e)
    const hit = marks.findLastIndex(m => p.x >= m.x && p.x <= m.x + m.w && p.y >= m.y && p.y <= m.y + m.h)
    if (hit >= 0) onChange(marks.filter((_, i) => i !== hit))
  }

  return (
    <div className={`relative ${className ?? ''}`} style={style}>
      {children}
      <div
        ref={layer}
        data-testid="marks"
        // multiply: like a real highlighter, the text stays black
        className={`absolute inset-0 mix-blend-multiply ${highlighting ? 'cursor-crosshair touch-none select-none' : 'pointer-events-none'}`}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          const p = at(e)
          setDraft({ ...p, w: 0, h: 0, startX: p.x, startY: p.y })
        }}
        onPointerMove={e => {
          if (!draft) return
          const p = at(e)
          setDraft({ ...draft, x: Math.min(p.x, draft.startX), y: Math.min(p.y, draft.startY), w: Math.abs(p.x - draft.startX), h: Math.abs(p.y - draft.startY) })
        }}
        onPointerUp={finish}
        onPointerCancel={() => setDraft(null)}
      >
        {[...marks, ...(draft ? [draft] : [])].map((m, i) => (
          <div key={i} className="absolute rounded-sm bg-yellow-200" style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />
        ))}
      </div>
    </div>
  )
}
