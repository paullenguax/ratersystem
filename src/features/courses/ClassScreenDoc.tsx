import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { DocContent } from '@/lib/classScreen'
import { MarkdownDoc, PdfFrame } from './DocViewer'
import { Markable, type Marking } from './Markable'

// A document on the class screen, where the trainer can highlight parts of
// it. Fills its container.
export function ClassScreenDoc({ doc, marking, zoom }: { doc: DocContent; marking: Marking; zoom: number }) {
  if (doc.docType === 'markdown') {
    return (
      <div className="h-full overflow-auto">
        <Markable {...marking} reflows className="min-h-full px-6 py-4"><MarkdownDoc doc={doc} large /></Markable>
      </div>
    )
  }
  if (doc.docType === 'image') return <ImageDoc doc={doc} marking={marking} zoom={zoom} />
  return <PdfDoc key={doc.url} doc={doc} marking={marking} zoom={zoom} />
}

function ImageDoc({ doc, marking, zoom }: { doc: DocContent; marking: Marking; zoom: number }) {
  const [ratio, setRatio] = useState<number | null>(null)
  return (
    <div className="h-full overflow-auto flex">
      {/* As large as fits, in the image's own shape, so marks stay on it */}
      <Markable {...marking} className="m-auto shrink-0" style={ratio ? { width: `calc(min(100vw, 100vh * ${ratio}) * ${zoom})`, aspectRatio: ratio } : undefined}>
        <img src={doc.url} alt={doc.title} className="size-full" draggable={false} onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1)} />
      </Markable>
    </div>
  )
}

interface PageSize { width: number; height: number }

function PdfDoc({ doc, marking, zoom }: { doc: DocContent; marking: Marking; zoom: number }) {
  const [pdf, setPdf] = useState<{ doc: PDFDocumentProxy; sizes: PageSize[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let destroy = () => {}
    async function load() {
      const { openPdf } = await import('@/lib/pdfPages')
      if (cancelled) return
      const task = openPdf(doc.url!)
      destroy = task.destroy
      const loaded = await task.promise
      const sizes = await Promise.all(Array.from({ length: loaded.numPages }, async (_, i) => {
        const { width, height } = (await loaded.getPage(i + 1)).getViewport({ scale: 1 })
        return { width, height }
      }))
      if (!cancelled) setPdf({ doc: loaded, sizes })
    }
    load().catch(err => {
      if (cancelled) return
      console.error('ClassScreenDoc: could not draw PDF, using the browser’s viewer', err)
      setFailed(true)
    })
    return () => { cancelled = true; destroy() }
  }, [doc.url])

  // Keep the same part of the document in view when the zoom changes
  const lastZoom = useRef(zoom)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || lastZoom.current === zoom) return
    const k = zoom / lastZoom.current
    lastZoom.current = zoom
    el.scrollTop = (el.scrollTop + el.clientHeight / 2) * k - el.clientHeight / 2
    el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * k - el.clientWidth / 2
  }, [zoom])

  if (failed) return <PdfFrame url={doc.url!} title={doc.title} toolbar={false} />
  if (!pdf) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  return (
    <div ref={scroller} tabIndex={-1} className="h-full overflow-auto bg-neutral-200 outline-none">
      {/* Everything inside is a percentage of the width, so marks keep their
          place at any zoom or window size */}
      <Markable {...marking} className="mx-auto" style={{ width: `${zoom * 100}%` }}>
        {pdf.sizes.map((size, i) => (
          <PdfPage key={i} pdf={pdf.doc} number={i + 1} size={size} last={i === pdf.sizes.length - 1} />
        ))}
      </Markable>
    </div>
  )
}

// Draws itself when it's near the visible part, and lets go of its pixels
// when it isn't, so long documents don't fill the memory
function PdfPage({ pdf, number, size, last }: { pdf: PDFDocumentProxy; number: number; size: PageSize; last: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [pixels, setPixels] = useState(0)

  useEffect(() => {
    const el = box.current!
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: el.closest('.overflow-auto'), rootMargin: '100% 0px' })
    io.observe(el)
    let timer = 0
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(() => setPixels(Math.round(el.clientWidth * window.devicePixelRatio)), 120)
    })
    ro.observe(el)
    return () => { io.disconnect(); ro.disconnect(); clearTimeout(timer) }
  }, [])

  useEffect(() => {
    const el = box.current!
    if (!near) { el.replaceChildren(); return }
    if (!pixels) return
    let cancelled = false
    let cancel = () => {}
    async function draw() {
      const page = await pdf.getPage(number)
      if (cancelled) return
      const viewport = page.getViewport({ scale: Math.min(pixels, 5000) / size.width })
      // Drawn aside and swapped in when done, so zooming doesn't flash white
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.className = 'absolute inset-0 size-full'
      const task = page.render({ canvas, viewport })
      cancel = () => task.cancel()
      await task.promise
      if (!cancelled) el.replaceChildren(canvas)
    }
    draw().catch(err => { if (!cancelled) console.error(`ClassScreenDoc: could not draw page ${number}`, err) })
    return () => { cancelled = true; cancel() }
  }, [pdf, number, size, near, pixels])

  return <div ref={box} data-page={number} className="relative bg-white" style={{ aspectRatio: size.width / size.height, marginBottom: last ? 0 : '1%' }} />
}
