import { createElement } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import JSZip from 'jszip'
import type { CourseMaterial, Test } from '@/types'
import { formatTestNumber } from '@/lib/testNumber'

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim()
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

async function fetchFile(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.arrayBuffer()
}

async function noteHtml(m: CourseMaterial): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const body = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, m.markdown ?? ''))
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(m.title)}</title><style>body{font:11pt/1.5 'Segoe UI',system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem}h1,h2,h3{color:#00528C}table{border-collapse:collapse}th,td{border:1px solid #bbb;padding:.3em .5em;text-align:left}</style></head><body>${body}</body></html>`
}

// One zip for trainers who'd rather run the day from a folder: recordings
// numbered in teaching order, files as uploaded, notes as .html (opens in a
// browser or Word). Returns the names of anything that couldn't be fetched.
export async function downloadDay({ zipName, tests, materials, onProgress }: {
  zipName: string
  tests: Test[]
  materials: CourseMaterial[]
  onProgress: (done: number, total: number) => void
}): Promise<string[]> {
  const zip = new JSZip()
  const failed: string[] = []
  const used = new Set<string>()
  const add = (path: string, data: ArrayBuffer | string) => {
    let name = path
    for (let i = 2; used.has(name); i++) name = path.replace(/(\.\w+)?$/, ` (${i})$1`)
    used.add(name)
    zip.file(name, data)
  }
  const total = tests.length + materials.length
  let done = 0

  for (const [i, t] of tests.entries()) {
    const label = `${String(i + 1).padStart(2, '0')} ${formatTestNumber(t.testId, t.category)} ${t.candidateName}`
    try {
      const ext = decodeURIComponent(new URL(t.recordingUrl).pathname).match(/\.(\w{2,4})$/)?.[1] ?? 'mp3'
      add(`Audio/${safeName(label)}.${ext}`, await fetchFile(t.recordingUrl))
    } catch (err) { console.error('downloadDay', label, err); failed.push(label) }
    onProgress(++done, total)
  }
  for (const m of materials) {
    try {
      if (m.kind === 'markdown') add(`Documents/${safeName(m.title)}.html`, await noteHtml(m))
      else if (m.url) add(`Documents/${safeName(m.fileName ?? m.title)}`, await fetchFile(m.url))
      else throw new Error('no file')
    } catch (err) { console.error('downloadDay', m.title, err); failed.push(m.title) }
    onProgress(++done, total)
  }

  if (failed.length < total) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await zip.generateAsync({ type: 'blob' }))
    a.download = `${safeName(zipName)}.zip`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }
  return failed
}
