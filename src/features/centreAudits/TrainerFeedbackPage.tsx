import { useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { httpsCallable } from 'firebase/functions'
import { functions } from '@/lib/firebase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorText, FEEDBACK_QUESTIONS, type FeedbackKey } from './types'
import logo from '@/assets/lenguax-wordmark.png'

// Public page, linked from the welcome email sent when a new centre's
// initial audit is signed off. The new Local Auditor rates their training.
type Link = { auditId: string; token: string }
type Info = { centreName: string; trainerName: string; auditorName: string; done: boolean }
const infoFn = httpsCallable<Link, Info>(functions, 'auditFeedbackInfo')
const submitFn = httpsCallable<Link & { ratings: Record<FeedbackKey, number>; comments: Record<FeedbackKey, string>; name: string }, unknown>(functions, 'auditFeedbackSubmit')

const KEYS = Object.keys(FEEDBACK_QUESTIONS) as FeedbackKey[]
const SCALE = [1, 2, 3, 4, 5]

export function TrainerFeedbackPage() {
  const { auditId = '', token = '' } = useParams()
  const [info, setInfo] = useState<Info | null>(null)
  const [ratings, setRatings] = useState<Partial<Record<FeedbackKey, number>>>({})
  const [comments, setComments] = useState<Record<FeedbackKey, string>>({ A: '', B: '', C: '', D: '' })
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    infoFn({ auditId, token }).then(({ data }) => { setInfo(data); setName(data.auditorName) }).catch(e => setError(errorText(e)))
  }, [auditId, token])

  async function submit() {
    setError('')
    setBusy(true)
    try {
      await submitFn({ auditId, token, ratings: ratings as Record<FeedbackKey, number>, comments, name: name.trim() })
      setDone(true)
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  const page = (children: ReactNode) => (
    <div className="min-h-screen bg-[#f5f7f9] flex flex-col items-center p-4 sm:p-6 sm:pt-12">
      <main className="w-full max-w-2xl space-y-6">
        <div className="text-center space-y-1">
          <img src={logo} alt="Lenguax" className="mx-auto w-[180px] h-auto mb-6" />
          <h1 className="text-sm text-muted-foreground">Local Auditor training feedback</h1>
        </div>
        <div className="bg-white rounded-lg border shadow-sm p-5 sm:p-6 space-y-6">{children}</div>
      </main>
    </div>
  )

  if (!info) return page(error ? <p role="alert">{error}</p> : <p className="text-muted-foreground">Loading…</p>)
  if (done || info.done) return page(
    <div className="space-y-2" role="status">
      <h2 className="text-lg font-semibold">Thank you</h2>
      <p>Your feedback on the training for {info.centreName} has been sent to the Compliance Monitoring Manager.</p>
    </div>
  )

  const trainer = info.trainerName || 'your trainer'
  const complete = KEYS.every(k => ratings[k])

  return page(
    <>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{info.centreName}</h2>
        <p>How satisfied were you with {info.trainerName ? `${trainer}’s` : 'your'} Local Auditor training? Choose a number for each, where <strong>1 = totally satisfied</strong> and <strong>5 = totally dissatisfied</strong>, and add a comment wherever you’d like to.</p>
      </div>
      {KEYS.map(k => (
        <fieldset key={k} className="space-y-2">
          <legend className="font-medium">{k}) {FEEDBACK_QUESTIONS[k]}</legend>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground w-24">Totally satisfied</span>
            {SCALE.map(n => (
              <label key={n} className={`flex size-10 cursor-pointer items-center justify-center rounded-md border text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#00528C] ${ratings[k] === n ? 'bg-[#00528C] text-white border-[#00528C] font-medium' : 'hover:bg-muted'}`}>
                <input type="radio" name={`rating-${k}`} value={n} checked={ratings[k] === n} onChange={() => setRatings(r => ({ ...r, [k]: n }))} className="sr-only" />
                {n}
              </label>
            ))}
            <span className="text-xs text-muted-foreground w-24">Totally dissatisfied</span>
          </div>
          <Label htmlFor={`comment-${k}`} className="sr-only">Comment on {FEEDBACK_QUESTIONS[k].toLowerCase()}</Label>
          <Textarea id={`comment-${k}`} rows={2} maxLength={1500} placeholder="Comment (optional)" value={comments[k]} onChange={e => setComments(c => ({ ...c, [k]: e.target.value }))} />
        </fieldset>
      ))}
      <div className="space-y-1">
        <Label htmlFor="feedback-name">Your name</Label>
        <Input id="feedback-name" value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} />
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button className="w-full" disabled={busy || !complete} onClick={submit}>{busy ? 'Sending…' : complete ? 'Send feedback' : 'Choose a number for each of A to D'}</Button>
    </>
  )
}
