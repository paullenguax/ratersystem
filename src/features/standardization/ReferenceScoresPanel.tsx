import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { doc, updateDoc, deleteField, serverTimestamp } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { formatTestNumber } from '@/lib/testNumber'
import type { Test } from '@/types'
import { Button } from '@/components/ui/button'

// Optional agreed reference levels per standardization test. When a test has
// them, rater feedback compares against them; when it doesn't, against the
// mean of the other raters (see feedbackReference.ts). Stored on the test_bank
// doc, which raters can't read, and never sent to them.

const DIMS = [
  { key: 'pronunciation', abbr: 'PRO', label: 'Pronunciation' },
  { key: 'structure',     abbr: 'STR', label: 'Structure' },
  { key: 'vocabulary',    abbr: 'VOC', label: 'Vocabulary' },
  { key: 'fluency',       abbr: 'FLU', label: 'Fluency' },
  { key: 'comprehension', abbr: 'COM', label: 'Comprehension' },
  { key: 'interactions',  abbr: 'INT', label: 'Interactions' },
] as const

type DimKey = typeof DIMS[number]['key']
type Values = Record<DimKey, string>

const EMPTY: Values = { pronunciation: '', structure: '', vocabulary: '', fluency: '', comprehension: '', interactions: '' }

function valuesFrom(t: Test): Values {
  const r = t.standardizationReference
  if (!r) return EMPTY
  return Object.fromEntries(DIMS.map(d => [d.key, String(r[d.key])])) as Values
}

function Row({ test }: { test: Test }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState<Values>(() => valuesFrom(test))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = test.standardizationReference

  const nums = DIMS.map(d => Number(values[d.key]))
  const valid = DIMS.every(d => /^[1-6]$/.test(values[d.key].trim()))
  const overall = valid ? Math.min(...nums) : null

  async function save() {
    if (!valid) return
    setSaving(true)
    setError(null)
    try {
      const r = Object.fromEntries(DIMS.map((d, i) => [d.key, nums[i]]))
      await updateDoc(doc(db, 'test_bank', test.id), {
        standardizationReference: { ...r, overall, setAt: serverTimestamp() },
      })
      await queryClient.invalidateQueries({ queryKey: ['tests'] })
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  async function clear() {
    if (!window.confirm(`Remove the reference scores for ${test.candidateName}?\n\nFeedback not yet released will compare against the group instead. Feedback already released doesn't change.`)) return
    setSaving(true)
    setError(null)
    try {
      await updateDoc(doc(db, 'test_bank', test.id), { standardizationReference: deleteField() })
      await queryClient.invalidateQueries({ queryKey: ['tests'] })
      setValues(EMPTY)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove')
    } finally {
      setSaving(false)
    }
  }

  return (
    <tr className="border-b align-middle">
      <td className="px-2 py-2">
        {test.testId != null && <span className="font-mono text-xs text-muted-foreground mr-1.5">{formatTestNumber(test.testId, 'standardization')}</span>}
        <span className="font-medium">{test.candidateName}</span>
      </td>
      {DIMS.map(d => (
        <td key={d.key} className="px-1 py-2 text-center">
          {editing ? (
            <input
              aria-label={`${test.candidateName} ${d.label} reference`}
              inputMode="numeric"
              maxLength={1}
              value={values[d.key]}
              onChange={e => setValues(v => ({ ...v, [d.key]: e.target.value.replace(/[^1-6]/g, '') }))}
              className="w-9 rounded border border-input px-1 py-0.5 text-center font-mono"
            />
          ) : (
            <span className="font-mono">{ref ? ref[d.key] : '—'}</span>
          )}
        </td>
      ))}
      <td className="px-1 py-2 text-center font-mono font-bold">
        {editing ? (overall ?? '—') : (ref ? ref.overall : '—')}
      </td>
      <td className="px-2 py-2 text-right whitespace-nowrap">
        {error && <span className="text-xs text-red-700 mr-2">{error}</span>}
        {editing ? (
          <>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setValues(valuesFrom(test)); setEditing(false) }}>Cancel</Button>
            <Button size="sm" disabled={!valid || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
          </>
        ) : (
          <>
            {ref && <Button variant="ghost" size="sm" disabled={saving} onClick={clear}>Remove</Button>}
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>{ref ? 'Edit' : 'Set'}</Button>
          </>
        )}
      </td>
    </tr>
  )
}

export function ReferenceScoresPanel({ tests }: { tests: Test[] }) {
  if (!tests.length) return null
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Reference scores <span className="font-normal text-muted-foreground">
          ({tests.filter(t => t.standardizationReference).length} of {tests.length} tests set, optional)
        </span>
      </summary>
      <p className="mt-2 text-muted-foreground">
        If you set reference scores for a test, rater feedback compares each rater with these. If you don't, it compares
        them with the average of the other raters (at least 3 needed). Raters never see the reference scores, only
        whether they were in line, harsh or lenient, and which kind of comparison was used. Overall is the lowest of the six.
        Changing a reference doesn't change feedback that's already been released.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="text-left px-2 py-2 font-medium">Test</th>
              {DIMS.map(d => <th key={d.key} className="px-1 py-2 font-medium" title={d.label}>{d.abbr}</th>)}
              <th className="px-1 py-2 font-medium" title="Overall (lowest of the six)">OVL</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tests.map(t => <Row key={t.id} test={t} />)}
          </tbody>
        </table>
      </div>
    </details>
  )
}
