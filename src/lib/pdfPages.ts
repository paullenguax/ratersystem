import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
// `?worker` bundles it as a .js file; SiteGround may not serve .mjs as a script
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'

// Image decoders and fallback fonts pdf.js fetches when a PDF needs them
// (copied into the build by the pdfjs-files plugin in vite.config.ts)
const FILES = import.meta.env.DEV
  ? `${import.meta.env.BASE_URL}node_modules/pdfjs-dist/`
  : `${import.meta.env.BASE_URL}pdfjs-${pdfjs.version}/`

// One worker for every open PDF. Passed explicitly, so closing one document
// doesn't shut it down for the others.
let worker: InstanceType<typeof pdfjs.PDFWorker> | null = null

// Opens a PDF for drawing page by page. Only the class screen needs this
// (it draws highlights over the pages), so import this file lazily.
export function openPdf(url: string): { promise: Promise<PDFDocumentProxy>; destroy: () => void } {
  // pdf.js's own types wrongly allow only null here
  worker ??= new pdfjs.PDFWorker({ port: new PdfWorker() as unknown as null })
  const task = pdfjs.getDocument({ url, worker, wasmUrl: `${FILES}wasm/`, standardFontDataUrl: `${FILES}standard_fonts/`, iccUrl: `${FILES}iccs/` })
  return { promise: task.promise, destroy: () => { task.destroy().catch(() => {}) } }
}
