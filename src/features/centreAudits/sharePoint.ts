// Copies audit files to SharePoint with the admin's own Microsoft sign-in,
// as certificates do (lib/oneDrive.ts), then records where they went. The
// files stay in Firebase Storage too: that's the copy the system works from.
// Uploads to the same path replace what's there, so running it again (after
// a Non-Standard is closed, say) just brings the folder up to date.
import { doc, getDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '@/lib/firebase'
import { sharePointSafe, uploadToSharePoint } from '@/lib/oneDrive'
import type { AuditFile, CentreAudit } from './types'

const SITE = 'SUPERADMIN'
const fileUrlFn = httpsCallable<{ auditId: string; fileId: string }, { url: string }>(functions, 'auditFileUrl')
const oversightUrlFn = httpsCallable<{ centreId: string; year: number }, { url: string }>(functions, 'oversightFileUrl')
const savedFn = httpsCallable<{ folderUrl: string; count: number; auditId?: string; centreId?: string; year?: number }, unknown>(functions, 'auditSharePointSaved')

const folderFor = (base: string, centreName: string, year: string | number) =>
  [...base.split('/').filter(Boolean).map(sharePointSafe), sharePointSafe(centreName), String(year)].join('/')

// The item's link, less its file name, is the folder's
const parentOf = (webUrl: string) => webUrl.slice(0, webUrl.lastIndexOf('/'))

async function copy(url: string, name: string, folder: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Couldn’t fetch ${name} (${res.status})`)
  const blob = await res.blob()
  return uploadToSharePoint(blob, sharePointSafe(name), folder, SITE, blob.type || 'application/octet-stream')
}

// Every file the audit has: signed copies, what was sent, and earlier
// submissions. Two files with one name get (2), (3)…
function allFiles(a: CentreAudit): AuditFile[] {
  const seen = new Set<string>()
  const used = new Map<string, number>()
  return [a.signedCopy, a.trainingRecordSigned, a.trainingRecord, ...a.files, ...a.history.flatMap(h => [h.signedCopy, ...h.files])]
    .filter((f): f is AuditFile => !!f && !seen.has(f.id) && !!seen.add(f.id))
    .map(f => {
      const n = (used.get(f.name.toLowerCase()) ?? 0) + 1
      used.set(f.name.toLowerCase(), n)
      if (n === 1) return f
      const dot = f.name.lastIndexOf('.')
      return { ...f, name: dot > 0 ? `${f.name.slice(0, dot)} (${n})${f.name.slice(dot)}` : `${f.name} (${n})` }
    })
}

export async function copyAuditToSharePoint(auditId: string, base: string): Promise<{ count: number; folderUrl: string }> {
  const snap = await getDoc(doc(db, 'centre_audits', auditId))
  if (!snap.exists()) throw new Error('Audit not found')
  const a = { id: snap.id, ...snap.data() } as CentreAudit
  const folder = folderFor(base, a.centreName, (a.form?.auditDate ?? a.auditDate ?? a.dueDate).slice(0, 4))
  const files = allFiles(a)
  if (!files.length) throw new Error('This audit has no files yet')
  let folderUrl = ''
  for (const f of files) {
    const { url } = (await fileUrlFn({ auditId, fileId: f.id })).data
    folderUrl = parentOf((await copy(url, f.name, folder)).webUrl)
  }
  await savedFn({ auditId, folderUrl, count: files.length })
  return { count: files.length, folderUrl }
}

export async function copyOversightToSharePoint(centreId: string, centreName: string, year: number, base: string): Promise<{ folderUrl: string }> {
  const { url } = (await oversightUrlFn({ centreId, year })).data
  const folderUrl = parentOf((await copy(url, `Oversight Report ${year} - ${centreName}.pdf`, folderFor(base, centreName, year))).webUrl)
  await savedFn({ centreId, year, folderUrl, count: 1 })
  return { folderUrl }
}
