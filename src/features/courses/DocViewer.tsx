import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { DocContent } from '@/lib/classScreen'

// Shows a PDF, image or note inside the page — used by Teach's side panel
// and the class screen (`presenting`: no PDF toolbar). Fills its container.
export function DocViewer({ doc, presenting = false }: { doc: DocContent; presenting?: boolean }) {
  if (doc.docType === 'markdown') {
    return (
      <div className="h-full overflow-auto px-6 py-4">
        {/* Larger on the class screen, to be read from across a room */}
        <div className={`manual-prose max-w-4xl mx-auto ${doc.keepLines ? '[&_p]:whitespace-pre-line' : ''}`} style={presenting ? { zoom: 1.5 } : undefined}>
          {doc.keepLines && <h1>{doc.title}</h1>}
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{doc.markdown ?? ''}</ReactMarkdown>
        </div>
      </div>
    )
  }
  if (doc.docType === 'image') return <img src={doc.url} alt={doc.title} className="size-full object-contain" />
  return <PdfFrame key={doc.url} url={doc.url!} title={doc.title} toolbar={!presenting} />
}

// Loaded as a blob and labelled as a PDF, so it displays even if it was
// uploaded without a content type (which would make the browser download it)
function PdfFrame({ url, title, toolbar }: { url: string; title: string; toolbar: boolean }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    fetch(url)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer() })
      .then(buf => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }))
        setSrc(objectUrl)
      })
      .catch(err => { console.error('DocViewer: could not load PDF', err); if (!cancelled) setFailed(true) })
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [url])

  if (failed) return <p className="p-6 text-sm text-muted-foreground">Couldn’t load this document.</p>
  if (!src) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  return <iframe src={`${src}#view=FitH&navpanes=0${toolbar ? '' : '&toolbar=0'}`} title={title} className="size-full border-0" />
}
