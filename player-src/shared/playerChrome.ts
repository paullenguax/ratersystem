import type { StorylineItem } from './types'
import teacLogo from '../assets/teac-logo.png'

// Layout pieces shared by examiner.ts and practice.ts, matching the live
// WordPress player package ("Lenguax blue & white", 2.0.x) so a preview or
// practice export looks like the real exam:
//   mode-branded  setup screens: a centred white-logo/blue card, no header
//                 or Notes rail, the button inside the card, address footer
//   mode-preview  question preview: header, no Notes rail, wide Next
//   mode-prompt   everything else: header, script card, Notes rail
//   mode-ended    the finished/rejected card
// player.css lays each mode out from the class on .examiner-shell.

export type ScreenMode = 'branded' | 'preview' | 'prompt' | 'ended'

// Setup screens drawn as a branded card (accept/reject, test data, room
// setup), as the live player does.
export const BRANDED_KINDS = new Set(['accept_reject_test', 'test_data_confirm', 'admin_checklist'])

export function modeFor(item: StorylineItem): ScreenMode {
  if (BRANDED_KINDS.has(item.kind)) return 'branded'
  if (item.kind === 'examiner_preview') return 'preview'
  return 'prompt'
}

export function setMode(mode: ScreenMode) {
  const shell = document.querySelector('.examiner-shell')
  if (!shell) return
  for (const m of ['branded', 'preview', 'prompt', 'ended']) shell.classList.toggle(`mode-${m}`, m === mode)
}

// "Prompt 3 of 12 · Part 1 — Questions" over a bar with one segment per
// prompt screen. Setup screens and the preview aren't counted, as in the
// live player; the slide's own name is added so a preview still shows which
// template slide is up.
export function renderProgress(items: StorylineItem[], index: number) {
  const label = document.getElementById('progress-label')
  const bar = document.getElementById('progress-bar')
  const prompts = items.map((it, i) => ({ it, i })).filter(({ it }) => modeFor(it) === 'prompt')
  const pos = prompts.findIndex(p => p.i === index)
  const item = items[index]
  if (label) {
    label.textContent = pos >= 0
      ? `Prompt ${pos + 1} of ${prompts.length}${item?.label ? ` · ${item.label}` : ''}`
      : item?.label || 'Preview questions'
  }
  if (bar) {
    bar.replaceChildren(...prompts.map(p => {
      const seg = document.createElement('span')
      if (p.i <= index) seg.className = 'done'
      return seg
    }))
  }
}

export function setCandidateName(name: string | undefined) {
  const wrap = document.getElementById('exam-cand')
  const el = document.getElementById('exam-cand-name')
  if (!wrap || !el) return
  wrap.hidden = !name
  el.textContent = name ?? ''
}

export function addBadge(text: string, className: string, title?: string) {
  const badges = document.getElementById('exam-badges')
  if (!badges) return
  const b = document.createElement('span')
  b.className = `exam-badge ${className}`
  b.textContent = text
  if (title) b.title = title
  badges.prepend(b)
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

// The big prep/response timer under the script on a timed slide.
export function setSlideTimerText(el: HTMLElement, label: string, seconds: number) {
  const [min, sec] = formatClock(seconds).split(':')
  el.innerHTML =
    `<span class="bt-label">${label}</span>` +
    `<span class="bt-digits">${min}<small>MIN</small>:${sec}<small>SEC</small></span>`
}

// The white logo strip at the top of a branded card; `big` on the accept
// and end screens, as in the live player.
export function brandLogoStrip(big = false): HTMLElement {
  const strip = document.createElement('div')
  strip.className = big ? 'branded-logo-strip big' : 'branded-logo-strip'
  const img = document.createElement('img')
  img.src = teacLogo
  img.alt = 'Test of English for Aeronautical Communication'
  strip.appendChild(img)
  return strip
}

// On a branded screen the slide's Next button lives inside the blue card
// (the nav row under the card is hidden). It just clicks the real #next-btn,
// whose disabled state syncProceedButton() copies across.
export function addProceedButton(content: HTMLElement, label: string) {
  const row = document.createElement('div')
  row.className = 'brand-btn-row'
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'brand-btn'
  btn.id = 'brand-next'
  btn.textContent = label
  btn.addEventListener('click', () => document.getElementById('next-btn')?.click())
  row.appendChild(btn)
  content.appendChild(row)
}

export function syncProceedButton() {
  const next = document.getElementById('next-btn') as HTMLButtonElement | null
  const proxy = document.getElementById('brand-next') as HTMLButtonElement | null
  if (next && proxy) proxy.disabled = next.disabled
}

// The finished / rejected screen: a big-logo branded card with the message
// as its title. Returns the blue body so a caller can add a link under it.
export function renderEndCard(card: HTMLElement, message: string): HTMLElement {
  card.innerHTML = ''
  card.classList.add('branded')
  card.appendChild(brandLogoStrip(true))
  const body = document.createElement('div')
  body.className = 'branded-content centred'
  const msg = document.createElement('div')
  msg.className = 'session-ended-message'
  msg.textContent = message
  body.appendChild(msg)
  card.appendChild(body)
  setMode('ended')
  return body
}
