// The Centre Audit Form (2022_1) as data. The upload page, the validation and
// the PDF all read it from here. `label` is the form's own wording; `help`
// prompts the auditor on what to look at. If the form is reissued, change
// VERSION: submitted audits keep their own PDF, so old ones aren't affected.
const VERSION = '2022_1'

const SECTIONS = [
  { id: 'P', title: 'Buildings, facilities and paperwork', items: [
    ['The Premises in general', 'Do they suit a professional setting?'],
    ['Car Parking', 'Is parking on site or nearby, and signposted? If not, is there public transport?'],
    ['Reception Area', 'Is it clear where visitors should go? Is the desk always staffed?'],
    ['Administrator’s Office', 'Is it locked when unattended? Is it shared, or overlooked by a window or glass wall? If so, how is the risk reduced?'],
    ['Administrator’s Secure Storage Facility', 'Who can use it? Where is the key kept? Are the external hard drive and test day paperwork inside?'],
    ['Storage of Historic Test Day Paperwork', 'Is it secure? Check a random sample of past test days.'],
    ['Administrator’s PC', 'Is it shared? Does the Administrator have their own login? Is any TEAC work saved on it?'],
    ['Candidate Waiting Area', 'Is it quiet, away from the test room, and out of reach of candidates who have finished?'],
    ['Candidate’s Secure Storage Facility', 'Is it locked, with each candidate’s belongings kept separate? Who holds the key?'],
    ['Bathrooms', 'Are they suitable and nearby?'],
    ['Test Room(s)', 'Is it quiet, private, comfortable and lockable? Can anyone see or hear in?'],
    ['Test Room Equipment', 'Is it good enough for high-stakes testing? Are the power and internet reliable?'],
    ['Health & Safety Policy', 'Is an up-to-date, signed policy on display? Are drills and safety checks recorded? If the policy is new or has changed since the last audit, attach a copy below.'],
  ] },
  { id: 'A', title: 'TEAC administration: the Administrator…', items: [
    ['accesses TEAC Portal to complete test booking.', 'Check a sample of past bookings.'],
    ['confirms test booking by email, attaching Notes for Candidates & Test Regulations for Candidates.', 'Check past emails. Were both documents always sent and mentioned?'],
    ['confirms test schedule with Examiner(s) by email.', 'Check past emails. Were they clear and accurate?'],
    ['accesses Portal to print Test Day Register & Candidate Test Form(s).', 'Was it done in good time, and was the paperwork kept confidential?'],
    ['prepares paperwork, test room (& key), & testing equipment/resources for Examiner.', 'Was everything ready early, with seating and equipment set up as the guidelines say?'],
    ['displays ‘Test in Progress’ signage in appropriate places.', 'Is it clear, and enough to keep noise down?'],
    ['welcomes candidate, registers fully against Test Day Register data, checking ID fully & confirming chosen test version.', ''],
    ['asks each candidate to sign Test Day Register to confirm agreement with test rules & regulations.', ''],
    ['allows candidate to secure personal belongings, including all switched off devices capable of recording, in the storage facility.', 'Was the candidate reminded that no recording devices are allowed in the test room?'],
    ['photographs candidate.', 'Head and shoulders only, against a plain background.'],
    ['escorts candidate to waiting area, with access to bathrooms.', ''],
    ['escorts candidate to test room when Examiner ready.', ''],
    ['monitors corridor outside test room during test, maintaining quiet / test privacy.', ''],
    ['escorts candidate from building via storage facility to collect their personal belongings.', 'Could a candidate take someone else’s belongings?'],
    ['accepts from Examiner safe return of digital voice recorder, all note paper, Candidate Test Forms & test room key, checking Forms are signed.', ''],
    ['destroys note paper used by candidate for note-taking during test.', ''],
    ['saves/labels (by name) candidate photograph into folder on TEAC-designated external hard-drive.', 'Is the drive always in the Administrator’s control?'],
    ['uploads candidate photograph to candidate page on Portal, using the cropping tool as necessary.', ''],
    ['saves/labels test recording (as per guidelines) into folder on the TEAC-designated external hard-drive (with photograph).', ''],
    ['transfers labelled recording to TEAC Head Office via the secure file transfer platform.', ''],
    ['deletes test recording from digital voice recorder.', ''],
    ['signs Test Day Register confirming all Administrator duties completed.', ''],
    ['stores test day paperwork (Test Day Register & Candidate Test Forms) securely, along with the digital voice recorder.', ''],
    ['clicks the ‘End of day confirmation’ on the Portal to confirm all tasks have been completed.', ''],
  ] },
].map(s => ({ ...s, items: s.items.map(([label, help], i) => ({ id: `${s.id}${i + 1}`, no: i + 1, label, help })) }))

const DECLARATIONS = {
  A: 'confirming that all prescribed procedures have been met.',
  B: 'confirming that any procedural errors witnessed during the audit and noted above will be acted upon and resolved before the next test day.',
}
const ITEMS = SECTIONS.flatMap(s => s.items.map(i => ({ ...i, section: s.title })))
const RESULTS = ['yes', 'no', 'na']
const MAX_COMMENT = 1000

// Keeps only known fields, so a draft can be saved half finished
function cleanForm(raw) {
  const answers = {}
  for (const { id } of ITEMS) {
    const a = raw?.answers?.[id]
    if (!a || typeof a !== 'object') continue
    const result = RESULTS.includes(a.result) ? a.result : null
    const comment = String(a.comment ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMMENT)
    if (result || comment) answers[id] = { result, comment }
  }
  return {
    auditDate: /^\d{4}-\d{2}-\d{2}$/.test(raw?.auditDate) ? raw.auditDate : '',
    declaration: ['A', 'B'].includes(raw?.declaration) ? raw.declaration : null,
    answers,
  }
}

// What still stops a cleaned form being submitted; '' when it's complete
function formProblem(form, today) {
  if (!form.auditDate) return 'Enter the date of the audit'
  if (form.auditDate > today) return 'The date of the audit can’t be in the future'
  const missing = ITEMS.filter(i => !form.answers[i.id]?.result)
  if (missing.length) return `${missing.length} question${missing.length === 1 ? ' still needs' : 's still need'} an answer`
  const bare = ITEMS.filter(i => form.answers[i.id].result !== 'yes' && !form.answers[i.id].comment)
  if (bare.length) return `Add a comment wherever you answered No or N/A (${bare.length} missing)`
  if (!form.declaration) return 'Choose declaration A or B'
  if (form.declaration === 'A' && ITEMS.some(i => form.answers[i.id].result === 'no')) {
    return 'Declaration A says every procedure was met, but you answered No to at least one. Choose B, or check your answers'
  }
  return ''
}

// The answers a reviewer needs to look at
const exceptions = form => ITEMS
  .filter(i => form.answers[i.id].result !== 'yes')
  .map(i => ({ id: i.id, label: i.label, section: i.section, ...form.answers[i.id] }))

module.exports = { VERSION, SECTIONS, ITEMS, DECLARATIONS, cleanForm, formProblem, exceptions }
