import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { doc, getDoc } from 'firebase/firestore'
import { Download } from 'lucide-react'
import { db } from '@/lib/firebase'
import { viewableDoc } from '@/lib/classScreen'
import type { CourseMaterial } from '@/types'
import { Button } from '@/components/ui/button'
import { DocViewer } from './DocViewer'

// One document in its own browser tab, named after the document. Opening the
// Storage URL directly labels the tab "course-materials/<id>…", so several
// open PDFs can't be told apart.
export function DocTabPage() {
  const { materialId } = useParams<{ materialId: string }>()
  const { data: material, isLoading, isError } = useQuery({
    queryKey: ['course-material', materialId],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'course_materials', materialId!))
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as CourseMaterial) : null
    },
    // Coming back to the tab mustn't disturb the page it was left on
    staleTime: Infinity,
  })
  const [downloadFailed, setDownloadFailed] = useState(false)
  const title = material?.title

  useEffect(() => {
    if (!title) return
    const previous = document.title
    document.title = title
    return () => { document.title = previous }
  }, [title])

  // The viewer's own save button would name the file after a random ID
  async function download(m: CourseMaterial) {
    setDownloadFailed(false)
    try {
      const res = await fetch(m.url!)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const objectUrl = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = m.fileName || m.title
      a.click()
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
    } catch (err) {
      console.error('DocTabPage: download failed', err)
      setDownloadFailed(true)
    }
  }

  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  const content = material ? viewableDoc(material) : null
  if (isError || !material || !content) return <p className="p-6 text-sm text-muted-foreground">Couldn’t load this document.</p>

  return (
    <div className="h-screen flex flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-1 text-sm">
        <h1 className="flex-1 min-w-0 truncate font-medium">{material.title}</h1>
        {downloadFailed && <span className="text-xs text-destructive">Couldn’t download it. Try again.</span>}
        {material.url && (
          <Button size="sm" variant="ghost" onClick={() => download(material)}>
            <Download className="size-3.5 mr-1.5" /> Download
          </Button>
        )}
      </header>
      <main className="flex-1 min-h-0"><DocViewer doc={content} /></main>
    </div>
  )
}
