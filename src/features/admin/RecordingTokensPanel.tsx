import { useState } from 'react'
import { httpsCallable } from 'firebase/functions'
import { KeyRound } from 'lucide-react'
import { functions } from '@/lib/firebase'
import { Button } from '@/components/ui/button'

type Report = {
  dryRun: boolean
  reissued: number
  foreign: number
  missing: number
  noUrl: number
  failureCount: number
  failures: { testDocIds: string[]; error: string }[]
}

// Raters now get recordings through 12-hour signed links, but any permanent
// link handed out before that still works until the file's download token is
// replaced. This runs reissueRecordingTokens: a dry run first, then for real.
export function RecordingTokensPanel() {
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(dryRun: boolean) {
    if (!dryRun && !window.confirm(
      'Reissue access tokens for all test-bank recordings?\n\n'
      + 'Every recording link handed out before now stops working. The test bank, Teach view and '
      + 'players pick up the new links automatically; anyone with a page open just needs to refresh.',
    )) return
    setBusy(true)
    setError(null)
    try {
      const res = await httpsCallable<{ dryRun: boolean }, Report>(functions, 'reissueRecordingTokens', { timeout: 540_000 })({ dryRun })
      setReport(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border p-4 space-y-3" aria-labelledby="rec-tokens-heading">
      <div className="flex items-start gap-4">
        <KeyRound className="size-5 mt-0.5 text-muted-foreground shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <h2 id="rec-tokens-heading" className="font-medium text-sm">Recording links</h2>
          <p className="text-xs text-muted-foreground">
            Raters get recordings through links that expire after 12 hours. Links handed out before that
            change never expire until the recording's access token is reissued. Check first, then reissue.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(true)}>Check</Button>
        <Button size="sm" disabled={busy || !report?.dryRun} onClick={() => run(false)}>Reissue tokens</Button>
      </div>
      {busy && <p className="text-xs text-muted-foreground" aria-live="polite">Working…</p>}
      {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
      {report && (
        <div className="text-xs space-y-1" aria-live="polite">
          <p>
            {report.dryRun ? 'Would reissue' : 'Reissued'}: <strong>{report.reissued}</strong> recording{report.reissued === 1 ? '' : 's'}.
            {report.foreign > 0 && <> {report.foreign} still in the old raterscores storage (can't be reissued; they keep their permanent link).</>}
            {report.missing > 0 && <> {report.missing} point to a file that no longer exists.</>}
            {report.noUrl > 0 && <> {report.noUrl} have no recording.</>}
          </p>
          {report.failureCount > 0 && (
            <p className="text-red-700">
              {report.failureCount} failed: {report.failures.map(f => `${f.testDocIds.join(', ')} (${f.error})`).join('; ')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
