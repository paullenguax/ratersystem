import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'

// The Accent Course is a separate static app (repo: Accent Course). Its editor
// (live script preview, audio uploads, theme) is a dev server that runs on
// the admin's own computer as a background service, so it can only be shown here when
// RaterSystem is opened on that computer. Elsewhere, use the private preview.

const SOURCES = {
  editor: {
    label: 'Editor (this computer)',
    url: 'http://localhost:5180/accent/',
    help: 'Edit scripts, upload audio and change the theme. Works only on the computer where the Accent Course editor runs. If nothing loads, it isn’t running here: use the preview.',
  },
  preview: {
    label: 'Private preview',
    url: 'https://lenguax.com/accent-preview/',
    help: 'The password-protected review copy, updated on every push to the content-recovery branch. View only.',
  },
} as const

type Source = keyof typeof SOURCES

export function AccentCoursePage() {
  const [source, setSource] = useState<Source>('editor')
  const s = SOURCES[source]

  return (
    <div className="flex h-[calc(100svh-5rem)] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Accent Course</h1>
        <div className="flex gap-1" role="tablist" aria-label="Which version">
          {(Object.keys(SOURCES) as Source[]).map(key => (
            <Button key={key} role="tab" aria-selected={source === key} size="sm"
              variant={source === key ? 'default' : 'outline'} onClick={() => setSource(key)}>
              {SOURCES[key].label}
            </Button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="ml-auto"
          render={<a href={s.url} target="_blank" rel="noreferrer" />}>
          Open in a new tab <ExternalLink />
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{s.help}</p>
      <iframe key={source} src={s.url} title={`Accent Course: ${s.label}`}
        className="w-full flex-1 rounded-lg border bg-white" />
    </div>
  )
}
