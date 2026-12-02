import jsPDF from 'jspdf'

export interface Caa5012Params {
  forenames: string
  surname:   string
  dateOfAssessment: string  // formatted e.g. "1 JAN 2025"
  level: '4' | '5' | '6'
  evaluator: string
  dateOfIssue: string       // formatted e.g. "1 JAN 2025"
  basePath: string
}

async function loadImage(src: string): Promise<string> {
  const resp = await fetch(src)
  const blob = await resp.blob()
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })
}

function formatDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase()
}

export function buildCaa5012DisplayName(p: { forenames: string; surname: string }) {
  return `${p.forenames.trim()} ${p.surname.trim()}`.trim()
}

export function buildCaa5012Filename(p: Caa5012Params) {
  const d = new Date(p.dateOfIssue + 'T00:00:00')
  const iso = `${String(d.getDate()).padStart(2,'0')}${String(d.getMonth()+1).padStart(2,'0')}${d.getFullYear()}`
  return `CAA5012 - ${p.forenames} ${p.surname} - ${iso}.pdf`
}

export async function buildCaa5012PDF(raw: Omit<Caa5012Params, 'forenames' | 'surname' | 'evaluator'> & {
  forenames: string; surname: string; evaluator: string
}): Promise<jsPDF> {
  const p: Caa5012Params = {
    ...raw,
    forenames: raw.forenames.trim().toUpperCase(),
    surname:   raw.surname.trim().toUpperCase(),
    evaluator: raw.evaluator.trim().toUpperCase(),
    dateOfAssessment: formatDate(raw.dateOfAssessment),
    dateOfIssue:      formatDate(raw.dateOfIssue),
  }

  const [bgData, sigData, stampData] = await Promise.all([
    loadImage(`${p.basePath}/CAA5012_ISSUE3_BLANK.png`),
    loadImage(`${p.basePath}/BR_Signature_Original.png`),
    loadImage(`${p.basePath}/Lenguax-Logo-Stamp.png`),
  ])

  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true })

  // Background: CAA5012 Issue 3 (Oct 2026), rendered at 300dpi from
  // public/UK CAA 5012-issue3 - Oct2026+.pdf. Coordinates below are text
  // baselines in mm, measured from that PDF (dotted line yMax - 1mm).
  pdf.addImage(bgData, 'PNG', 0, 0, 210, 297)

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.setTextColor(0, 0, 0)

  // Section 1: applicant details
  pdf.text(p.forenames, 60,  98.8)
  pdf.text(p.surname,  130,  98.8)

  // Section 3: testing body certification
  pdf.text(`${p.forenames} ${p.surname}`,  46, 163.3)
  pdf.text(p.evaluator,                    15, 171.4)
  pdf.text(p.dateOfAssessment,             64, 179.5)

  // Level tick: X centred in the box (boxes span y 193.6–198.0)
  const levelX: Record<string, number> = { '4': 32.9, '5': 80.6, '6': 121.3 }
  pdf.text('X', levelX[p.level], 197.2, { align: 'center' })

  pdf.setFontSize(8)
  pdf.text('LENGUAX ENGLISH LANGUAGE TRAINING, TESTING AND RESEARCH LTD', 70, 218.3)
  pdf.setFontSize(11)
  pdf.text('GBR-LTB-0002',  90, 227.4)   // Language Testing Body UK Approval Number
  pdf.text('BEN RIMRON',   107, 236.7)   // Authorised signatory
  pdf.text(p.dateOfIssue,  169, 248.1)   // Date

  pdf.addImage(sigData,   'PNG', 108, 230, 50, 25)
  pdf.addImage(stampData, 'PNG', 170, 200, 25, 38)

  return pdf
}
