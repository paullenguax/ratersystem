import { useState } from 'react'
import { ref, listAll, uploadBytes, getDownloadURL } from 'firebase/storage'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { storage, db } from '@/lib/firebase'
import { CheckCircle2, Upload, RefreshCw, ExternalLink, Download } from 'lucide-react'

// ─── Phoneme data types ───────────────────────────────────────────────────────
interface PhonemeCell {
  ipa: string
  example: string
  highlighted: string
  needsSchwa: boolean
  // Sounds said around this one when recording ('ə' = "uh"), from GPronTool's
  // src/schwa.js via phonemes.json. Missing in older JSON (then needsSchwa).
  frame?: { before: string; after: string }
  // Optional: printed as the sound instead of the highlighted letters, and a note
  // to the actor (set per sound in GPronTool's languages.js)
  say?: string
  actorNote?: string
  // Written by GPronTool/generate-phonemes-json.js from src/audioIds.js — the same
  // names the app requests. Without the "-{voice}.mp3" suffix. Missing in old JSON.
  phonemeFile?: string
  wordFile?: string
}

interface PhonemeSection {
  title: string
  subtitle: string
  category: string
  cells: PhonemeCell[]
}

interface LangData {
  name: string
  flag: string
  defaultVoice: string
  sections: PhonemeSection[]
}

// ─── Language metadata (mirrors GPronTool/src/languages.js) ─────────────────
// Update this list when adding/removing languages in GPronTool.
const LANGUAGES: { code: string; name: string; flag: string }[] = [
  { code: 'english',           name: 'English (British RP)',       flag: '🇬🇧' },
  { code: 'american_english',  name: 'English (General American)', flag: '🇺🇸' },
  { code: 'australian_english',name: 'English (General Australian)',flag: '🇦🇺' },
  { code: 'spanish',           name: 'Spanish (Castilian)',         flag: '🇪🇸' },
  { code: 'french',            name: 'French (Parisian)',           flag: '🇫🇷' },
  { code: 'italian',           name: 'Italian (Standard)',          flag: '🇮🇹' },
  { code: 'turkish',           name: 'Turkish',                    flag: '🇹🇷' },
  { code: 'russian',           name: 'Russian',                    flag: '🇷🇺' },
  { code: 'portuguese',        name: 'Portuguese (Brazilian)',      flag: '🇧🇷' },
  { code: 'mandarin',          name: 'Mandarin Chinese',           flag: '🇨🇳' },
  { code: 'japanese',          name: 'Japanese (Tokyo)',            flag: '🇯🇵' },
  { code: 'arabic',            name: 'Arabic (MSA)',               flag: '🇸🇦' },
  { code: 'hindi',             name: 'Hindi (Standard)',            flag: '🇮🇳' },
  { code: 'korean',            name: 'Korean (Seoul)',              flag: '🇰🇷' },
]

type Voice = 'male' | 'female'

// ─── Language Toggles ────────────────────────────────────────────────────────
function LanguageToggles() {
  const qc = useQueryClient()
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)

  const { data: status = {}, isLoading } = useQuery({
    queryKey: ['pron-status'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'pronunciation_config', 'status'))
      return snap.exists() ? (snap.data() as Record<string, string>) : {}
    },
  })

  const toggle = async (code: string) => {
    const current = (status as Record<string, string>)[code] ?? 'active'
    const next = current === 'active' ? 'coming_soon' : 'active'
    setSaving(code)
    setSaveError(null)
    try {
      await setDoc(doc(db, 'pronunciation_config', 'status'), { [code]: next }, { merge: true })
      await qc.invalidateQueries({ queryKey: ['pron-status'] })
    } catch (e) {
      // Used to fail silently (e.g. when Firestore rules refused the write)
      setSaveError(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setSaving(null)
    }
  }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground mb-4">
        Controls which languages appear as active on{' '}
        <a href="https://lenguax.com/pronunciation/" target="_blank" rel="noreferrer" className="underline">
          lenguax.com/pronunciation
        </a>.
        Changes take effect immediately.
      </p>
      {saveError && <p className="text-sm text-red-600">{saveError}</p>}
      {LANGUAGES.map(({ code, name, flag }) => {
        const s = (status as Record<string, string>)[code] ?? 'active'
        const active = s !== 'coming_soon'
        return (
          <div key={code} className="flex items-center justify-between p-3 rounded-lg border">
            <div className="flex items-center gap-2">
              <span className="text-xl">{flag}</span>
              <span className="text-sm font-medium">{name}</span>
              <span className="text-xs text-muted-foreground font-mono">({code})</span>
            </div>
            <button
              onClick={() => void toggle(code)}
              disabled={saving === code}
              className={`disabled:opacity-50 px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                active
                  ? 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100'
                  : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100'
              }`}
            >
              {active ? 'Active' : 'Coming soon'}
            </button>
          </div>
        )
      })}
    </div>
  )
}

// ─── Audio Manager ───────────────────────────────────────────────────────────
// Lists files in Firebase Storage phoneme-audio/ and allows direct upload.
// Filter by language prefix to see what's present.

interface StorageFile {
  name: string
  path: string
}

function AudioManager() {
  const [filterLang, setFilterLang] = useState('')
  const [filterVoice, setFilterVoice] = useState<Voice | ''>('')
  const [uploading, setUploading] = useState<string | null>(null)
  const qc = useQueryClient()

  const { data: files = [], isLoading, isFetching } = useQuery<StorageFile[]>({
    queryKey: ['pron-audio-files'],
    queryFn: async () => {
      const result = await listAll(ref(storage, 'phoneme-audio'))
      return result.items.map(item => ({ name: item.name, path: item.fullPath }))
    },
    staleTime: 30_000,
  })

  const handleUpload = async (uploadFile: File) => {
    const name = uploadFile.name
    setUploading(name)
    try {
      await uploadBytes(ref(storage, `phoneme-audio/${name}`), uploadFile)
      qc.invalidateQueries({ queryKey: ['pron-audio-files'] })
    } finally {
      setUploading(null)
    }
  }

  const filtered = files.filter(f => {
    if (filterLang && !f.name.startsWith(filterLang + '-')) return false
    if (filterVoice && !f.name.endsWith(`-${filterVoice}.mp3`)) return false
    return true
  })

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Files are stored at <code className="text-xs bg-muted px-1 rounded">phoneme-audio/</code> in Firebase Storage
        named <code className="text-xs bg-muted px-1 rounded">{'{lang}-{phoneme|word}-{id}-{voice}.mp3'}</code>.
        Name each recording exactly as listed in the Script Generator's filename CSV (or after the → in the actor script).
      </p>

      {/* Filters + upload */}
      <div className="flex gap-3 flex-wrap items-center">
        <select
          value={filterLang}
          onChange={e => setFilterLang(e.target.value)}
          className="border rounded-lg px-3 py-1.5 text-sm bg-background"
        >
          <option value="">All languages</option>
          {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.flag} {l.name}</option>)}
        </select>

        <div className="flex rounded-lg overflow-hidden border">
          {(['', 'female', 'male'] as const).map(v => (
            <button
              key={v}
              onClick={() => setFilterVoice(v)}
              className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                filterVoice === v ? 'bg-sky-600 text-white' : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              {v === '' ? 'Both' : v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>

        <button
          onClick={() => qc.invalidateQueries({ queryKey: ['pron-audio-files'] })}
          disabled={isFetching}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border hover:bg-muted transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>

        <label className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-sky-600 text-white hover:bg-sky-700 cursor-pointer transition-colors">
          <Upload className="w-3.5 h-3.5" />
          {uploading ? `Uploading ${uploading}…` : 'Upload MP3'}
          <input
            type="file"
            accept="audio/mpeg,.mp3"
            multiple
            className="hidden"
            onChange={e => {
              if (!e.target.files) return
              void Promise.all(Array.from(e.target.files).map(handleUpload))
            }}
          />
        </label>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}

      {!isLoading && (
        <div>
          <p className="text-xs text-muted-foreground mb-2">
            Showing {filtered.length} of {files.length} files
          </p>
          <div className="border rounded-lg divide-y max-h-[500px] overflow-y-auto">
            {filtered.length === 0 && (
              <p className="text-sm text-muted-foreground p-4 text-center">No files found</p>
            )}
            {filtered.map(f => (
              <AudioFileRow key={f.name} file={f} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function AudioFileRow({ file }: { file: StorageFile }) {
  const [url, setUrl] = useState<string | null>(null)

  const handlePlay = async () => {
    if (!url) {
      const u = await getDownloadURL(ref(storage, file.path))
      setUrl(u)
    }
    new Audio(url || await getDownloadURL(ref(storage, file.path))).play()
  }

  // Derive metadata from filename: {lang}-{type}-{ipa}-{voice}.mp3
  const parts = file.name.replace('.mp3', '').split('-')
  const voice = parts[parts.length - 1]

  return (
    <div className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40">
      <CheckCircle2 className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />
      <span className="font-mono text-xs text-muted-foreground flex-1 min-w-0 truncate">{file.name}</span>
      <span className={`text-xs px-1.5 py-0.5 rounded-full ${voice === 'female' ? 'bg-pink-50 text-pink-700' : 'bg-blue-50 text-blue-700'}`}>
        {voice}
      </span>
      <button
        onClick={() => void handlePlay()}
        className="text-xs text-sky-600 hover:underline flex-shrink-0"
      >
        ▶ play
      </button>
    </div>
  )
}

// ─── Script Generator ────────────────────────────────────────────────────────

const PHONEMES_URL = 'https://lenguax.com/pronunciation/phonemes.json'

function displayExample(example: string) {
  return (example || '').replace(/\s*\([^)]*\)\s*$/, '').trim()
}

function extractPhonemeSound(highlighted: string, fallback: string) {
  const m = highlighted?.match(/\[([^\]]+)\]/)
  return m ? m[1] : fallback
}

function formatEmphasis(highlighted: string, example: string) {
  if (!highlighted) return example
  return highlighted.replace(/\[([^\]]+)\]/g, (_, p) => p.toUpperCase())
}

function downloadText(filename: string, content: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
  a.download = filename
  a.click()
}

function generatePack(langCode: string, lang: LangData, voice: Voice) {
  const actorLines: string[] = []
  const csvLines = ['language,section,type,ipa,example,phoneme_sound,emphasis,filename']

  const seenWords = new Set<string>()
  let n = 0
  const sep = '='.repeat(70)
  actorLines.push('', sep, `${lang.name.toUpperCase()} – ${voice.toUpperCase()} VOICE`, sep, '')
  // For non-professional speakers recording at home; delete this block for studio pros
  actorLines.push(
    'RECORDING TIPS',
    '- Record in a quiet room with soft furnishings (a wardrobe full of clothes works well).',
    '  Turn off fans, air conditioning and notifications.',
    '- A phone voice-memo app is fine. Hold the phone about 20 cm from your mouth,',
    '  slightly to one side, and keep that distance the whole time.',
    '- If your app has noise cancelling or "enhance" settings, turn them off.',
    '- First, record about 5 seconds of yourself saying the first two items and send it',
    '  to us to check before you record everything.',
    '- Speak at your normal volume, clearly and a little slowly. Don\'t whisper or shout.',
    '- If you make a mistake, just pause and say the item again. We will use the last take.',
    '- Take a break whenever you need one. A glass of water helps.',
    '',
    sep,
    '',
  )
  actorLines.push(
    'For each item: (a) say the word naturally, then (b) say the sound.',
    'Where (b) shows extra letters, say them too, smoothly, as one breath:',
    '  "p-uh"   = the sound followed by a short, relaxed "uh"',
    '  "uh-ng"  = a short "uh" leading into the sound',
    '  "a-pp-a" = the sound held long between two "a" vowels',
    'Leave about a second of silence between recordings.',
    '',
  )

  for (const section of lang.sections) {
    actorLines.push(`\n### ${section.title} ###`)
    if (section.subtitle) actorLines.push(`*${section.subtitle}*`)
    actorLines.push('')

    const type = section.category === 'tone' ? 'tone' : 'phoneme'

    for (const cell of section.cells) {
      // Show the example as the actor reads it: native script + romanisation, no gloss
      // ("바다 bada (sea)" → "바다 bada"). cell.word is only the romanised part.
      const shown        = displayExample(cell.example)
      const phonemeSound = cell.say || extractPhonemeSound(cell.highlighted, cell.ipa)
      const emphasis     = formatEmphasis(cell.highlighted, cell.example)
      const phonemeFile  = `${cell.phonemeFile}-${voice}.mp3`
      const wordFile     = cell.wordFile ? `${cell.wordFile}-${voice}.mp3` : ''
      // The same keyword can illustrate two sounds (e.g. 나라 for n and ɾ): record it once
      const newWord      = !!wordFile && !seenWords.has(wordFile)
      if (wordFile) seenWords.add(wordFile)

      n++
      actorLines.push(`[${n}] /${cell.ipa}/`)
      if (type !== 'tone') {
        actorLines.push(newWord
          ? `  a) Say the word: **${shown}**   → ${wordFile}`
          : `  a) (word "${shown}" already recorded above)`)
      }
      const frame = cell.frame ?? { before: '', after: cell.needsSchwa ? 'ə' : '' }
      const framed = [frame.before, phonemeSound, frame.after]
        .filter(Boolean).map(x => (x === 'ə' ? 'uh' : x)).join('-')
      const soundLine = type === 'tone'
        ? `Say: **${shown}**  [focus on the pitch contour]`
        : frame.before || frame.after
          ? `Say the sound [${cell.ipa}] as: **${framed}**`
          : `Say the sound on its own: **-${phonemeSound}-** [${cell.ipa}]`
      actorLines.push(`  ${type === 'tone' ? 'a' : 'b'}) ${soundLine}   → ${phonemeFile}`)
      if (cell.actorNote) actorLines.push(`     NOTE: ${cell.actorNote}`)
      actorLines.push('')

      csvLines.push(`"${lang.name}","${section.title}",${type},"${cell.ipa}","${shown}","${phonemeSound}","${emphasis}","${phonemeFile}"`)
      if (newWord) csvLines.push(`"${lang.name}","${section.title}",word,"","${shown}","","","${wordFile}"`)
    }
  }

  downloadText(`${langCode}-${voice}-voice_actor_script.txt`, actorLines.join('\n'))
  downloadText(`${langCode}-${voice}-filenames.csv`, csvLines.join('\n'))
}

function ScriptGenerator() {
  const [selectedLang, setSelectedLang] = useState('')
  const [voice, setVoice] = useState<Voice>('female')

  const { data: phonemeData, isLoading, error } = useQuery<Record<string, LangData>>({
    queryKey: ['phoneme-data'],
    // SiteGround's cache can serve an old copy after a deploy (old words and
    // filenames in the pack), so ask for a fresh one every time
    queryFn: () => fetch(`${PHONEMES_URL}?t=${Date.now()}`, { cache: 'no-store' }).then(r => r.json()),
    staleTime: Infinity,
  })

  const lang = selectedLang && phonemeData ? phonemeData[selectedLang] : null
  const outdated = !!lang && lang.sections.some(s => s.cells.some(c => !c.phonemeFile))
  const totalCells = lang ? lang.sections.reduce((n, s) => n + s.cells.length, 0) : 0

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Choose a language and voice, then download the voice actor script and filename reference directly from here.
        Upload the returned MP3s using the <strong>Audio Manager</strong> tab.
      </p>

      <div className="flex gap-3 flex-wrap items-center">
        <select
          value={selectedLang}
          onChange={e => setSelectedLang(e.target.value)}
          className="border rounded-lg px-3 py-1.5 text-sm bg-background"
        >
          <option value="">Select language…</option>
          {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.flag} {l.name}</option>)}
        </select>

        <div className="flex rounded-lg overflow-hidden border">
          {(['female', 'male'] as Voice[]).map(v => (
            <button
              key={v}
              onClick={() => setVoice(v)}
              className={`px-3 py-1.5 text-sm font-medium transition-colors capitalize ${
                voice === v ? 'bg-sky-600 text-white' : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              {v}
            </button>
          ))}
        </div>

        {lang && !outdated && (
          <button
            onClick={() => generatePack(selectedLang, lang, voice)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-sky-600 text-white hover:bg-sky-700 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download pack ({totalCells} sounds)
          </button>
        )}

        {outdated && (
          <span className="text-sm text-red-500">
            The live phonemes.json has no audio filenames yet — deploy the latest pronunciation app first.
          </span>
        )}
        {isLoading && <span className="text-sm text-muted-foreground">Loading phoneme data…</span>}
        {error && <span className="text-sm text-red-500">Could not load phoneme data — is the pronunciation app deployed?</span>}
      </div>

      {lang && (
        <div className="rounded-lg border p-4 space-y-1 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">{lang.flag} {lang.name}</p>
          {lang.sections.map(s => (
            <p key={s.title} className="text-xs">{s.title} — {s.cells.length} sounds</p>
          ))}
        </div>
      )}

      <div className="rounded-lg border p-4 space-y-2">
        <div className="flex items-center gap-2">
          <ExternalLink className="w-4 h-4 text-muted-foreground" />
          <p className="text-sm font-medium">Firebase Storage rules</p>
        </div>
        <p className="text-xs text-muted-foreground">
          Make sure <code className="bg-muted px-1 rounded">phoneme-audio/</code> has public read in Firebase Console → Storage → Rules:
        </p>
        <pre className="text-xs font-mono bg-gray-900 text-green-400 rounded-lg p-3 overflow-x-auto">
{`match /phoneme-audio/{file} {
  allow read;
}`}
        </pre>
      </div>
    </div>
  )
}

// ─── Page ────────────────────────────────────────────────────────────────────

const TABS = ['Languages', 'Audio Manager', 'Script Generator'] as const
type Tab = typeof TABS[number]

export function PronunciationAdminPage() {
  const [tab, setTab] = useState<Tab>('Languages')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Pronunciation Tool Admin</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage languages, audio files, and voice actor packs for{' '}
          <a href="https://lenguax.com/pronunciation/" target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-1">
            lenguax.com/pronunciation <ExternalLink className="w-3 h-3" />
          </a>
        </p>
      </div>

      <div className="flex border-b border-border">
        {TABS.map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t
                ? 'border-sky-600 text-sky-700'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div>
        {tab === 'Languages'        && <LanguageToggles />}
        {tab === 'Audio Manager'    && <AudioManager />}
        {tab === 'Script Generator' && <ScriptGenerator />}
      </div>
    </div>
  )
}
