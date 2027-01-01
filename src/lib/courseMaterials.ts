import { addDoc, collection, deleteDoc, doc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore'
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage'
import { db, storage } from '@/lib/firebase'
import type { Course, CourseMaterial, MaterialPlacement } from '@/types'

export async function fetchMaterials(): Promise<CourseMaterial[]> {
  const snap = await getDocs(collection(db, 'course_materials'))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as CourseMaterial)
    .sort((a, b) => (a.day ?? 99) - (b.day ?? 99) || a.title.localeCompare(b.title))
}

// Where a new material lands. `course` scope needs the run's ID.
export interface MaterialTarget {
  scope: CourseMaterial['scope']
  courseId?: string | null
  day?: number | null
  // Refresher scope: undefined = let the user choose, null = every refresher
  refresherNumber?: number | null
}

export const SCOPE_LABELS: Record<CourseMaterial['scope'], string> = {
  rater: 'All rater courses',
  refresher: 'All refresher courses',
  course: 'This course only',
  library: 'General documents',
}

// Does a placement (or a refresher item's RC number) reach this run? An RC
// number limits refresher material to runs of that set.
function placementReaches(p: MaterialPlacement, course: Pick<Course, 'kind' | 'number'>): boolean {
  return p.kind === course.kind && (p.kind !== 'refresher' || !p.number || p.number === course.number)
}

// A run shows its own materials, the shared ones for its kind (for a
// refresher: all-refresher ones plus its own RC set's), and any General
// documents set to show on it.
export function materialsForCourse(all: CourseMaterial[], course: Pick<Course, 'id' | 'kind' | 'number'>): CourseMaterial[] {
  return all.filter(m =>
    (m.scope === 'course' && m.courseId === course.id)
    || (m.scope === course.kind && placementReaches({ kind: m.scope, number: m.refresherNumber }, course))
    || (m.scope === 'library' && (m.showIn ?? []).some(p => placementReaches(p, course))))
}

// Which days of a run an item appears on: a day number, or null for the
// whole course.
export function materialDays(m: CourseMaterial, course: Pick<Course, 'kind' | 'number'>): (number | null)[] {
  const days = m.scope === 'library'
    ? (m.showIn ?? []).filter(p => placementReaches(p, course)).map(p => p.day ?? null)
    : [m.day ?? null]
  return [...new Set(days)]
}

export function placementLabel(p: MaterialPlacement): string {
  if (p.kind === 'refresher') return `${p.number ? `RC${p.number}` : 'All refreshers'}${p.day ? ` · Day ${p.day}` : ''}`
  return p.day ? `Rater · Day ${p.day}` : 'Rater · any day'
}

export async function uploadMaterialFile(
  file: File,
  target: MaterialTarget,
  updatedByName: string,
  onProgress: (pct: number) => void,
): Promise<void> {
  // Create the doc first so the file sits under its ID in Storage
  const ref = await addDoc(collection(db, 'course_materials'), {
    scope: target.scope,
    courseId: target.courseId ?? null,
    day: target.day ?? null,
    refresherNumber: target.scope === 'refresher' ? target.refresherNumber ?? null : null,
    title: file.name.replace(/\.[^.]+$/, ''),
    kind: 'file',
    fileName: file.name,
    contentType: file.type || null,
    size: file.size,
    updatedByName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  const path = `course-materials/${ref.id}/${file.name}`
  try {
    const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type || undefined })
    await new Promise<void>((resolve, reject) => {
      task.on('state_changed', s => onProgress(Math.round((s.bytesTransferred / s.totalBytes) * 100)), reject, resolve)
    })
    const url = await getDownloadURL(task.snapshot.ref)
    await updateDoc(ref, { storagePath: path, url })
  } catch (e) {
    // Don't leave a doc pointing at nothing
    await deleteDoc(ref)
    throw e
  }
}

// Swaps the file behind an existing item, keeping its ID, title, day,
// placements and session-plan links. The new file gets its own path so
// nobody is served a cached copy of the old one; the old file is removed
// only once the new one is in place.
export async function replaceMaterialFile(
  m: CourseMaterial,
  file: File,
  updatedByName: string,
  onProgress: (pct: number) => void,
): Promise<void> {
  const path = `course-materials/${m.id}/${Date.now()}-${file.name}`
  const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type || undefined })
  await new Promise<void>((resolve, reject) => {
    task.on('state_changed', s => onProgress(Math.round((s.bytesTransferred / s.totalBytes) * 100)), reject, resolve)
  })
  const url = await getDownloadURL(task.snapshot.ref)
  await updateDoc(doc(db, 'course_materials', m.id), {
    storagePath: path,
    url,
    fileName: file.name,
    contentType: file.type || null,
    size: file.size,
    updatedByName,
    updatedAt: serverTimestamp(),
  })
  if (m.storagePath && m.storagePath !== path) {
    await deleteObject(storageRef(storage, m.storagePath)).catch(() => {})
  }
}

export async function createNote(title: string, target: MaterialTarget, updatedByName: string, markdown?: string): Promise<string> {
  const ref = await addDoc(collection(db, 'course_materials'), {
    scope: target.scope,
    courseId: target.courseId ?? null,
    day: target.day ?? null,
    refresherNumber: target.scope === 'refresher' ? target.refresherNumber ?? null : null,
    title,
    kind: 'markdown',
    markdown: markdown ?? `# ${title}\n\n`,
    updatedByName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return ref.id
}

export async function deleteMaterial(m: CourseMaterial): Promise<void> {
  if (m.storagePath) {
    // Already gone from Storage is fine — the record is what matters
    await deleteObject(storageRef(storage, m.storagePath)).catch(() => {})
  }
  await deleteDoc(doc(db, 'course_materials', m.id))
}

export function formatSize(bytes?: number | null): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
