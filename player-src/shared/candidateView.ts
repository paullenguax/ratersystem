import type { StorylineItem, CandidateInstructionLine } from './types'
import { renderInlineMarkup } from './markup'
import teacLogo from '../assets/teac-logo.png'

// What the candidate window shows, shared by candidate.ts (the real second
// screen) and the examiner/practice players' "Candidate sees" mini-monitor
// in the Notes rail, so the two can never disagree about what is on the
// candidate's screen.

// Several slides can share one candidateState (e.g. Part 3's four
// sub-slides all stay on "Task3"): the one with content to show stands for
// the whole group.
export function representativeFor(items: StorylineItem[], state: string): StorylineItem | undefined {
  const group = items.filter(i => i.candidateState === state)
  return group.find(i => i.media?.images?.length || i.candidateInstructions?.length) ?? group[0]
}

export function buildInstructions(lines: CandidateInstructionLine[]): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'candidate-instructions'
  let list: HTMLUListElement | null = null
  for (const line of lines) {
    // A line written wholly in `[ … ]` is a secondary "how to do the task"
    // note (e.g. "[ Take notes to explain the details. ]") — set it apart
    // from the prompts it follows with an indent (see .candidate-instruction-note).
    const isNote = /^\s*\[[\s\S]*\]\s*$/.test(line.text)
    if (line.bullet) {
      if (!list) {
        list = document.createElement('ul')
        wrap.appendChild(list)
      }
      const li = document.createElement('li')
      li.innerHTML = renderInlineMarkup(line.text)
      if (isNote) li.className = 'candidate-instruction-note'
      if (line.color) li.style.color = line.color
      list.appendChild(li)
    } else {
      list = null
      const p = document.createElement('p')
      p.innerHTML = renderInlineMarkup(line.text)
      if (isNote) p.className = 'candidate-instruction-note'
      if (line.color) p.style.color = line.color
      wrap.appendChild(p)
    }
  }
  return wrap
}

// Largest whole-px font size at which `box` shows all its content (the box
// is `max-*: 100%; overflow: hidden`, so scroll* > client* means it
// overflows). Binary search between lo and hi.
export function fitFontToBox(box: HTMLElement, lo: number, hi: number) {
  const fits = () => box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1
  box.style.fontSize = `${hi}px`
  if (fits()) return
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    box.style.fontSize = `${mid}px`
    if (fits()) lo = mid
    else hi = mid
  }
  box.style.fontSize = `${lo}px`
}

// The "Candidate sees" block at the top of the Notes rail: a small drawn
// monitor showing the panel the candidate window has up for `state` —
// pictures (click to enlarge), the on-screen instructions, or the TEAC logo.
export function renderMonitor(
  container: HTMLElement,
  items: StorylineItem[],
  state: string | undefined,
  onZoom: (img: HTMLImageElement) => void,
) {
  container.replaceChildren()
  const rep = state ? representativeFor(items, state) : undefined

  const title = document.createElement('div')
  title.className = 'notes-subtitle'
  title.textContent = 'Candidate sees'

  const monitor = document.createElement('div')
  monitor.className = 'monitor'
  const screen = document.createElement('div')
  screen.className = 'monitor-screen'

  const images = rep?.media?.images ?? []
  images.forEach((url, i) => {
    const thumb = document.createElement('div')
    thumb.className = 'monitor-thumb'
    thumb.title = 'Click to enlarge'
    const img = document.createElement('img')
    img.src = url
    img.alt = ''
    thumb.addEventListener('click', () => onZoom(img))
    thumb.appendChild(img)
    if (images.length > 1) {
      const tag = document.createElement('span')
      tag.className = 'monitor-thumb-label'
      tag.textContent = String.fromCharCode(65 + i)
      thumb.appendChild(tag)
    }
    const zoom = document.createElement('span')
    zoom.className = 'monitor-zoom'
    thumb.appendChild(zoom)
    screen.appendChild(thumb)
  })

  let text: HTMLElement | null = null
  if (rep?.candidateInstructions?.length) {
    text = buildInstructions(rep.candidateInstructions)
    text.classList.add('monitor-text')
    screen.appendChild(text)
  } else if (!images.length) {
    const logo = document.createElement('img')
    logo.className = 'monitor-logo'
    logo.src = teacLogo
    logo.alt = 'TEAC logo'
    screen.appendChild(logo)
  }
  screen.classList.toggle('monitor-split', images.length > 0 && !!text)

  const neck = document.createElement('div')
  neck.className = 'monitor-neck'
  const foot = document.createElement('div')
  foot.className = 'monitor-foot'
  monitor.append(screen, neck, foot)
  container.append(title, monitor)

  if (text) {
    const box = text
    requestAnimationFrame(() => fitFontToBox(box, 4, 14))
  }
}
