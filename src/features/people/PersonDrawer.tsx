import { useEffect, useState } from 'react'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  collection, addDoc, doc, updateDoc, setDoc, deleteDoc,
  query, where, getDocs, writeBatch, serverTimestamp,
} from 'firebase/firestore'
import { useQueryClient } from '@tanstack/react-query'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '@/lib/firebase'
import { startActAs } from '@/lib/actAs'
import type { Person } from '@/types'
import { CoursesAttendedSection } from '@/features/courses/CourseExposure'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from '@/components/ui/sheet'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const setPersonEmailFn = httpsCallable<{ personId: string; email: string }, { hasLogin: boolean; changed: boolean }>(functions, 'setPersonEmail')
const sendSignInLinkFn = httpsCallable<{ personId: string }, { created: boolean; movedFrom: string | null; email: string }>(functions, 'sendSignInLink')

const schema = z.object({
  name: z.string().min(1, 'Required'),
  email: z.string().email('Invalid email'),
  role: z.enum(['admin', 'senior_rater', 'trainee', 'examiner']),
  status: z.enum(['active', 'inactive', 'suspended']),
  notes: z.string().optional(),
})
type FormData = z.infer<typeof schema>

interface Props {
  open: boolean
  onClose: () => void
  person?: Person
}

export function PersonDrawer({ open, onClose, person }: Props) {
  const queryClient = useQueryClient()
  const isEdit = !!person

  const [raterNumberInput, setRaterNumberInput] = useState('')
  const [canStandardize, setCanStandardize] = useState(false)
  const [isTrainer, setIsTrainer] = useState(false)
  const [canViewAudits, setCanViewAudits] = useState(false)
  const [uidInput, setUidInput] = useState('')
  const [linking, setLinking] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [linkDone, setLinkDone] = useState(false)
  const [sendingLink, setSendingLink] = useState(false)
  const [linkResult, setLinkResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [actAsBusy, setActAsBusy] = useState(false)
  const [actAsError, setActAsError] = useState('')

  const { register, handleSubmit, control, reset, setError, watch, formState: { errors, isSubmitting, isDirty } } =
    useForm<FormData>({
      resolver: zodResolver(schema),
      defaultValues: { name: '', email: '', role: 'senior_rater', status: 'active', notes: '' },
    })

  useEffect(() => {
    if (open) {
      reset(person
        ? { name: person.name, email: person.email, role: person.role, status: person.status, notes: person.notes ?? '' }
        : { name: '', email: '', role: 'senior_rater', status: 'active', notes: '' }
      )
      setRaterNumberInput(person?.raterNumber?.toString() ?? '')
      setCanStandardize(person?.canStandardize ?? false)
      setIsTrainer(person?.isTrainer ?? false)
      setCanViewAudits(person?.canViewAudits ?? false)
      setUidInput('')
      setLinkError('')
      setLinkDone(false)
      setLinkResult(null)
      setActAsError('')
    }
  }, [open, person, reset])

  async function sendSignInLink() {
    if (!person) return
    setSendingLink(true)
    setLinkResult(null)
    try {
      const { data } = await sendSignInLinkFn({ personId: person.id })
      setLinkResult({
        ok: true,
        text: `Sent to ${data.email}${data.created ? ' — a login was created for them' : data.movedFrom ? ` — their sign-in was moved here from ${data.movedFrom}` : ''}.`,
      })
      if (data.created) queryClient.invalidateQueries({ queryKey: ['people'] })
    } catch (e) {
      setLinkResult({ ok: false, text: e instanceof Error ? e.message : 'Could not send the link' })
    } finally {
      setSendingLink(false)
    }
  }

  async function viewAs() {
    if (!person) return
    setActAsBusy(true)
    setActAsError('')
    try {
      await startActAs(person.id)
    } catch (e) {
      setActAsError(e instanceof Error ? e.message : 'Could not open their view')
    } finally {
      setActAsBusy(false)
    }
  }

  async function onSubmit(data: FormData) {
    const q = query(collection(db, 'people'), where('email', '==', data.email))
    const snap = await getDocs(q)
    const duplicate = snap.docs.find(d => d.id !== person?.id)
    if (duplicate) {
      setError('email', { message: 'Email already in use' })
      return
    }

    const rn = parseInt(raterNumberInput)
    const payload = {
      name: data.name, email: data.email, role: data.role, status: data.status,
      notes: data.notes ?? '',
      raterNumber: !isNaN(rn) && rn > 0 ? rn : null,
      canStandardize,
      isTrainer,
      canViewAudits,
    }

    if (isEdit) {
      // Move their sign-in to the new address first, so a refusal (address
      // already someone else's login) leaves the record unchanged too
      if (data.email.trim().toLowerCase() !== (person.email ?? '').trim().toLowerCase()) {
        try {
          await setPersonEmailFn({ personId: person.id, email: data.email })
        } catch (e) {
          setError('email', { message: e instanceof Error ? e.message : 'Could not change their sign-in email' })
          return
        }
      }
      await updateDoc(doc(db, 'people', person.id), payload)

      // If name changed, propagate to denormalized raterName on scores + assignments
      if (data.name !== person.name) {
        const [scoreSnap, assignSnap] = await Promise.all([
          getDocs(query(collection(db, 'scores'), where('raterId', '==', person.id))),
          getDocs(query(collection(db, 'assignments'), where('raterId', '==', person.id))),
        ])
        for (let i = 0; i < scoreSnap.docs.length; i += 499) {
          const batch = writeBatch(db)
          scoreSnap.docs.slice(i, i + 499).forEach(d => batch.update(d.ref, { raterName: data.name }))
          await batch.commit()
        }
        for (let i = 0; i < assignSnap.docs.length; i += 499) {
          const batch = writeBatch(db)
          assignSnap.docs.slice(i, i + 499).forEach(d => batch.update(d.ref, { raterName: data.name }))
          await batch.commit()
        }
        queryClient.invalidateQueries({ queryKey: ['assignments'] })
        queryClient.invalidateQueries({ queryKey: ['scores'] })
      }
    } else {
      await addDoc(collection(db, 'people'), { ...payload, createdAt: serverTimestamp() })
    }

    queryClient.invalidateQueries({ queryKey: ['people'] })
    onClose()
  }

  async function linkAccount() {
    if (!person) return
    const newUid = uidInput.trim()
    if (!newUid) { setLinkError('Paste the Firebase UID first.'); return }
    if (newUid === person.id) {
      // Already linked — just stamp linkedAt and we're done
      await updateDoc(doc(db, 'people', person.id), { linkedAt: serverTimestamp() })
      queryClient.invalidateQueries({ queryKey: ['people'] })
      setLinkDone(true)
      setTimeout(onClose, 1500)
      return
    }

    setLinkError('')
    setLinking(true)
    try {
      // 1. Create the new people doc using the Firebase UID as its ID
      await setDoc(doc(db, 'people', newUid), {
        name: person.name,
        email: person.email,
        role: person.role,
        status: person.status,
        notes: person.notes ?? '',
        createdAt: person.createdAt ?? serverTimestamp(),
        linkedAt: serverTimestamp(),
      })

      // 2. Re-point all scores that belong to this person
      const scoreSnap = await getDocs(query(collection(db, 'scores'), where('raterId', '==', person.id)))
      for (let i = 0; i < scoreSnap.docs.length; i += 499) {
        const batch = writeBatch(db)
        scoreSnap.docs.slice(i, i + 499).forEach(d => batch.update(d.ref, { raterId: newUid }))
        await batch.commit()
      }

      // 3. Re-point all assignments that belong to this person
      const assignSnap = await getDocs(query(collection(db, 'assignments'), where('raterId', '==', person.id)))
      for (let i = 0; i < assignSnap.docs.length; i += 499) {
        const batch = writeBatch(db)
        assignSnap.docs.slice(i, i + 499).forEach(d => batch.update(d.ref, { raterId: newUid }))
        await batch.commit()
      }

      // 4. Delete the old people doc
      await deleteDoc(doc(db, 'people', person.id))

      queryClient.invalidateQueries({ queryKey: ['people'] })
      queryClient.invalidateQueries({ queryKey: ['assignments'] })
      queryClient.invalidateQueries({ queryKey: ['scores'] })
      setLinkDone(true)
      setTimeout(onClose, 1500)
    } catch (e) {
      setLinkError('Something went wrong. Check the UID and try again.')
    } finally {
      setLinking(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{isEdit ? 'Edit person' : 'Add person'}</SheetTitle>
        </SheetHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4 py-4">
          <div className="space-y-1">
            <Label>Name</Label>
            <Input {...register('name')} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>

          <div className="space-y-1">
            <Label>Email</Label>
            <Input type="email" {...register('email')} />
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
            {isEdit && person.canvasUserId && watch('email') !== person.email && (
              <p className="text-xs text-amber-700">
                They sign in through Canvas, which resets this to their Canvas email at their next sign-in. To change it for good, change it in Canvas.
              </p>
            )}
            {isEdit && !person.canvasUserId && (
              <p className="text-xs text-muted-foreground">Their sign-in email changes with it.</p>
            )}
          </div>

          <div className="space-y-1">
            <Label>Role</Label>
            <Controller name="role" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="senior_rater">Senior Rater</SelectItem>
                  <SelectItem value="trainee">Trainee</SelectItem>
                  <SelectItem value="examiner">Examiner</SelectItem>
                </SelectContent>
              </Select>
            )} />
          </div>

          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <input
              type="checkbox"
              checked={canStandardize}
              onChange={e => setCanStandardize(e.target.checked)}
              className="rounded"
            />
            <span>Can do standardization work</span>
          </label>

          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isTrainer}
              onChange={e => setIsTrainer(e.target.checked)}
              className="rounded"
            />
            <span>Trainer (runs courses — admins always are)</span>
          </label>

          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <input
              type="checkbox"
              checked={canViewAudits}
              onChange={e => setCanViewAudits(e.target.checked)}
              className="rounded"
            />
            <span>Can see Centre Audits, without changing anything (admins always can)</span>
          </label>

          <div className="space-y-1">
            <Label>Status</Label>
            <Controller name="status" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
            )} />
          </div>

          <div className="space-y-1">
            <Label>Rater number</Label>
            <Input
              type="number"
              min="1"
              value={raterNumberInput}
              onChange={e => setRaterNumberInput(e.target.value)}
              placeholder="Optional — stable Rasch ID"
              className="w-40"
            />
          </div>

          <div className="space-y-1">
            <Label>Notes</Label>
            <Textarea {...register('notes')} rows={3} />
          </div>

          {isEdit && <CoursesAttendedSection person={person} />}

          <SheetFooter className="mt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save'}</Button>
          </SheetFooter>
        </form>

        {/* View as — opens the app as this person sees it, in its own tab */}
        {isEdit && person.role !== 'admin' && (
          <div className="border-t pt-5 mt-2 space-y-1">
            <p className="text-sm font-medium">See what they see</p>
            <Button type="button" variant="outline" size="sm" disabled={actAsBusy} onClick={viewAs}>
              {actAsBusy ? 'Opening…' : `View as ${person.name.split(' ')[0] || 'them'}`}
            </Button>
            <p className="text-xs text-muted-foreground">
              Opens a new tab signed in as them, look only: nothing can be saved there. Your own tabs stay signed in as you. Each use is logged.
            </p>
            {actAsError && <p className="text-xs text-destructive">{actAsError}</p>}
          </div>
        )}

        {/* Link Firebase account — edit mode only */}
        {isEdit && (
          <div className="border-t pt-5 mt-2 space-y-3">
            <div>
              <p className="text-sm font-medium">Firebase account</p>
            </div>
            <div className="space-y-1">
              <Button type="button" variant="outline" size="sm" disabled={sendingLink || isDirty || !person.email} onClick={sendSignInLink}>
                {sendingLink ? 'Sending…' : 'Email a sign-in link'}
              </Button>
              <p className="text-xs text-muted-foreground">
                {isDirty
                  ? 'Save your changes first.'
                  : `Emails ${person.email || 'them'} a link to set a password, and tells them that's the address they sign in with. Creates a login if they don't have one yet.`}
              </p>
              {linkResult && <p className={`text-xs ${linkResult.ok ? 'text-green-700' : 'text-destructive'}`}>{linkResult.text}</p>}
            </div>
            {person.linkedAt || linkDone ? (
              <p className="text-sm text-green-700 font-medium">
                ✓ Account linked
                {person.linkedAt && (
                  <span className="text-xs text-muted-foreground font-normal ml-2">
                    {new Date((person.linkedAt as any).seconds * 1000).toLocaleDateString()}
                  </span>
                )}
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Paste the UID from Firebase Console → Authentication. All scores and
                  assignments will be moved to the new ID so nothing is lost.
                </p>
                <div className="flex gap-2">
                  <Input
                    placeholder="Firebase UID (e.g. abc123xyz…)"
                    value={uidInput}
                    onChange={e => { setUidInput(e.target.value); setLinkError('') }}
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={linking || !uidInput.trim()}
                    onClick={linkAccount}
                  >
                    {linking ? 'Linking…' : 'Link'}
                  </Button>
                </div>
                {linkError && <p className="text-xs text-destructive">{linkError}</p>}
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
