import { EMAIL_RE } from './types'

export interface ParsedCentre { name: string; auditorName: string; auditorEmail: string; nextDue: string; problem: string }

// 31/03/2027 is read the British way round; 2027-03-31 also works
export function parseDay(text: string): string {
  const t = text.trim()
  const uk = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  const iso = uk ? `${uk[3]}-${uk[2].padStart(2, '0')}-${uk[1].padStart(2, '0')}` : t
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : ''
}

// Rows copied from a spreadsheet (tabs), or typed with commas
export function parseCentres(text: string, existing: string[]): ParsedCentre[] {
  const seen = new Set(existing.map(n => n.trim().toLowerCase()))
  return text.split(/\r?\n/).filter(l => l.trim()).map(line => {
    const [name = '', auditorName = '', email = '', due = ''] = line.split(line.includes('\t') ? '\t' : ',').map(s => s.trim())
    const nextDue = parseDay(due)
    const key = name.toLowerCase()
    const problem = !name ? 'No centre name'
      : seen.has(key) ? 'Already on the list'
      : !EMAIL_RE.test(email) ? 'Email missing or not valid'
      : !nextDue ? 'Due date missing or not valid'
      : ''
    seen.add(key)
    return { name, auditorName, auditorEmail: email.toLowerCase(), nextDue, problem }
  })
}
