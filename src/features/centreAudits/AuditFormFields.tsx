import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { londonDay, type AuditForm, type FormDefinition } from './types'

const CHOICES = [['yes', 'Yes'], ['no', 'No'], ['na', 'N/A']] as const

interface Props {
  definition: FormDefinition
  form: AuditForm
  // After a failed submit: point out what's missing
  showMissing: boolean
  onChange: (form: AuditForm) => void
}

export function AuditFormFields({ definition, form, showMissing, onChange }: Props) {
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const anyNo = Object.values(form.answers).some(a => a.result === 'no')
  const answer = (id: string, patch: Partial<AuditForm['answers'][string]>) =>
    onChange({ ...form, answers: { ...form.answers, [id]: { ...(form.answers[id] ?? { result: null, comment: '' }), ...patch } } })

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <Label htmlFor="audit-date">Date of the audit</Label>
        <Input id="audit-date" type="date" max={londonDay()} value={form.auditDate} onChange={e => onChange({ ...form, auditDate: e.target.value })} className="w-44" />
      </div>

      {definition.sections.map(section => (
        <section key={section.id}>
          <h3 className="text-base font-semibold text-[#00528C]">{section.title}</h3>
          <div className="divide-y">
            {section.items.map(item => {
              const a = form.answers[item.id]
              const needsComment = a?.result === 'no' || a?.result === 'na'
              const missing = showMissing && (!a?.result || (needsComment && !a.comment.trim()))
              return (
                <fieldset key={item.id} data-missing={missing || undefined} className={`py-4 space-y-2 ${missing ? 'border-l-4 border-l-amber-400 pl-3' : ''}`}>
                  <legend className="sr-only">{item.label}</legend>
                  <div className="sm:flex sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="font-medium" aria-hidden>{item.no}. {item.label}</p>
                      {item.help && <p className="text-sm text-muted-foreground">{item.help}</p>}
                    </div>
                    <div className="mt-2 sm:mt-0 flex shrink-0 self-start rounded-md border overflow-hidden w-fit">
                      {CHOICES.map(([value, label]) => (
                        <label key={value} className={`cursor-pointer px-3.5 py-2 text-sm border-l first:border-l-0 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring ${a?.result === value ? 'bg-[#00528C] text-white' : 'hover:bg-muted'}`}>
                          <input type="radio" className="sr-only" name={item.id} checked={a?.result === value} onChange={() => answer(item.id, { result: value })} />
                          {label}
                        </label>
                      ))}
                    </div>
                  </div>
                  {needsComment || a?.comment || opened.has(item.id) ? (
                    <Textarea
                      rows={2} maxLength={1000} value={a?.comment ?? ''} onChange={e => answer(item.id, { comment: e.target.value })}
                      aria-label={`Comment on ${item.label}`}
                      placeholder={a?.result === 'no' ? 'What happens instead, or what will be done and by when?' : a?.result === 'na' ? 'Why doesn’t this apply?' : 'Comment'}
                    />
                  ) : (
                    <Button type="button" size="sm" variant="ghost" className="-ml-2 text-muted-foreground" onClick={() => setOpened(new Set(opened).add(item.id))}>Add comment</Button>
                  )}
                </fieldset>
              )
            })}
          </div>
        </section>
      ))}

      <fieldset className="space-y-2">
        <legend className="text-base font-semibold text-[#00528C]">Declaration</legend>
        <p>In signing this form, I am:</p>
        {(['A', 'B'] as const).map(k => (
          <label key={k} className={`flex items-start gap-2 rounded-md border p-3 ${k === 'A' && anyNo ? 'text-muted-foreground' : 'cursor-pointer'}`}>
            <input type="radio" name="declaration" className="mt-1" disabled={k === 'A' && anyNo} checked={form.declaration === k} onChange={() => onChange({ ...form, declaration: k })} />
            <span>{k}) {definition.declarations[k]}{k === 'A' && anyNo && ' (Not available because you answered No to at least one question.)'}</span>
          </label>
        ))}
      </fieldset>
    </div>
  )
}
