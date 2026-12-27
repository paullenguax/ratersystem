const crypto = require('crypto')
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https')
const { onDocumentUpdated, onDocumentWritten } = require('firebase-functions/v2/firestore')
const { defineSecret } = require('firebase-functions/params')
const admin = require('firebase-admin')
const { resolveItems } = require('./resolveItems')

admin.initializeApp()

const CANVAS_CLIENT_SECRET = defineSecret('CANVAS_CLIENT_SECRET')
const WEBHOOK_SECRET = defineSecret('ENROLLMENT_WEBHOOK_SECRET')
const RESEND_API_KEY = defineSecret('RESEND_API_KEY')
const STORYLINE_SYNC_SECRET = defineSecret('STORYLINE_SYNC_SECRET')
const BENCHMARK_SERVICE_ACCOUNT_KEY = defineSecret('BENCHMARK_SERVICE_ACCOUNT_KEY')
const CANVAS_URL = 'https://courses.lenguax.com'
const CANVAS_CLIENT_ID = '10000000000002'
const REDIRECT_URI = 'https://lenguax.com/ratersystem/auth/canvas/callback'
const SECTION_END_GRACE_DAYS = 7
const WELL_KNOWN_RATER_THRESHOLD = 100
const SELF_SERVE_TESTS_PER_RATER = 4

// ── helpers ───────────────────────────────────────────────────────────────────

async function getCanvasToken() {
  const db = admin.firestore()
  const snap = await db.doc('config/canvas').get()
  if (!snap.exists) throw new HttpsError('not-found', 'Canvas config not set up')
  const token = snap.data().apiToken
  if (!token) throw new HttpsError('not-found', 'Canvas API token not configured')
  return token
}

// A session started by actAsUser is look-only: it must never be able to
// change anything, through rules or through a function.
function assertNotActingAs(request) {
  if (request.auth?.token?.impersonatedBy) {
    throw new HttpsError('permission-denied', 'You are viewing as someone else, so nothing can be changed here. Close this tab to go back to your own account.')
  }
}

async function assertAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
  assertNotActingAs(request)
  const db = admin.firestore()
  const snap = await db.collection('people').doc(request.auth.uid).get()
  if (!snap.exists || snap.data().role !== 'admin') {
    throw new HttpsError('permission-denied', 'Admin access required')
  }
}

// Admins, or anyone with people.isTrainer (runs rater/refresher courses).
async function assertTrainer(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
  assertNotActingAs(request)
  const snap = await admin.firestore().collection('people').doc(request.auth.uid).get()
  const p = snap.exists ? snap.data() : null
  if (!p || (p.role !== 'admin' && p.isTrainer !== true)) {
    throw new HttpsError('permission-denied', 'Trainer access required')
  }
}

// ── syncAdminClaim ────────────────────────────────────────────────────────────
// Mirrors people/{uid}.role onto an `admin: true` Auth custom claim, so
// Storage Security Rules can check request.auth.token.admin directly instead
// of doing a cross-service Firestore read (firestore.get()/exists() from
// Storage rules was found to silently fail in this project — root cause
// unresolved, but custom claims are the standard, documented pattern for
// this anyway and sidestep it entirely). Firestore rules keep using the
// direct people/{uid} lookup as before — this only affects Storage.
// Also sets `trainer: true` for admins and people.isTrainer, for the
// course-materials Storage path.
// Custom claims only take effect on a user's NEXT ID token — an already
// signed-in session needs to sign out/in (or wait for the ~hourly refresh)
// to pick up a change made here.
exports.syncAdminClaim = onDocumentWritten('people/{personId}', async (event) => {
  const uid = event.params.personId
  const after = event.data.after?.data()
  const isAdmin = after?.role === 'admin'
  const isTrainer = isAdmin || after?.isTrainer === true
  const claims = { ...(isAdmin && { admin: true }), ...(isTrainer && { trainer: true }) }
  try {
    await admin.auth().setCustomUserClaims(uid, Object.keys(claims).length ? claims : null)
  } catch (err) {
    // Auth user may not exist yet (e.g. people doc created before first login) — safe to ignore.
    console.error(`syncAdminClaim: failed to set claim for ${uid}`, err.message)
  }
})

function getBenchmarkAdminApp() {
  const existing = admin.apps.find(a => a?.name === 'benchmarkAdmin')
  if (existing) return existing
  return admin.initializeApp(
    { credential: admin.credential.cert(JSON.parse(BENCHMARK_SERVICE_ACCOUNT_KEY.value())) },
    'benchmarkAdmin'
  )
}

async function canvasFetch(path, token, options = {}) {
  const res = await fetch(`${CANVAS_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  return res
}

// Follows Canvas Link header pagination, returns all results
async function canvasFetchAll(path, token) {
  const results = []
  let url = `${CANVAS_URL}${path}`
  while (url) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) throw new HttpsError('internal', `Canvas API error: ${res.status} ${res.statusText}`)
    const data = await res.json()
    results.push(...data)
    const link = res.headers.get('Link')
    const next = link?.match(/<([^>]+)>;\s*rel="next"/)
    url = next ? next[1] : null
  }
  return results
}

async function writeEnrollmentLog(entry) {
  const db = admin.firestore()
  await db.collection('canvasEnrollmentLog').add({
    ...entry,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  })
}

function namesLikelyMatch(a, b) {
  const na = (a || '').toLowerCase().replace(/\s+/g, ' ').trim()
  const nb = (b || '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!na || !nb) return false
  if (na === nb) return true
  const wa = na.split(' ')
  const wb = nb.split(' ')
  const overlap = wa.filter(w => wb.includes(w)).length
  return overlap >= 2 || (overlap >= 1 && Math.min(wa.length, wb.length) === 1)
}

// Resolves a Canvas identity by email, then picks the active student section
// enrollment the self-serve exam should use. Only courses on the curated
// allow-list (config/canvas.courses, minus any marked noExam) count, so an unrelated course (Accent
// course, a clone not yet listed) can never capture the exam. When `uid` is
// given, sections where the rater already has a confirmed/published set are
// passed over, so someone still active in an old Rater Course lands on their
// current refresher. Among what's left, the newest cohort wins (section
// start_at, then course start_at, then created_at). If every candidate is
// finished, the newest one is returned so the caller shows "already submitted".
// Returns null if no Canvas account or no allow-listed active section exists.
// Shared by requestSelfAssignment and canvasAuth's self-serve auto-provisioning.
async function resolveActiveRaterSection(email, apiToken, { uid } = {}) {
  const db = admin.firestore()
  const searchRes = await canvasFetch(
    `/api/v1/accounts/self/users?search_term=${encodeURIComponent(email)}&per_page=10`,
    apiToken
  )
  if (!searchRes.ok) throw new HttpsError('internal', `Canvas API error: ${searchRes.status}`)
  const candidates = await searchRes.json()
  const normalEmail = email.toLowerCase().trim()
  const canvasUser = candidates.find(u =>
    (u.login_id || '').toLowerCase() === normalEmail || (u.email || '').toLowerCase() === normalEmail
  )
  if (!canvasUser) return null

  const configSnap = await db.doc('config/canvas').get()
  // Courses ticked "Certification exam" on Canvas Sync (noExam unset). The
  // rest (e.g. the Teacher Course) are listed only for syncing and enrolment.
  const knownCourseIds = new Set((configSnap.data()?.courses || []).filter(c => !c.noExam).map(c => Number(c.id)))

  const enrollments = (await canvasFetchAll(
    `/api/v1/users/${canvasUser.id}/enrollments?type[]=StudentEnrollment&state[]=active&per_page=100`,
    apiToken
  )).filter(e => knownCourseIds.has(Number(e.course_id)))
  if (enrollments.length === 0) return null

  const courseById = new Map()
  const options = []
  const seenSections = new Set()
  for (const e of enrollments) {
    if (seenSections.has(e.course_section_id)) continue
    seenSections.add(e.course_section_id)
    if (!courseById.has(e.course_id)) {
      const courseRes = await canvasFetch(`/api/v1/courses/${e.course_id}`, apiToken)
      courseById.set(e.course_id, courseRes.ok ? await courseRes.json() : null)
    }
    const course = courseById.get(e.course_id)
    if (!course) continue
    const sectionRes = await canvasFetch(`/api/v1/sections/${e.course_section_id}`, apiToken)
    if (!sectionRes.ok) continue
    const section = await sectionRes.json()
    options.push({ course, section })
  }
  if (options.length === 0) return null

  const startOf = o => o.section.start_at || o.course.start_at || o.course.created_at || null
  options.sort((a, b) => {
    const da = startOf(a), dbb = startOf(b)
    if (da && dbb) return new Date(dbb) - new Date(da)
    if (!da && dbb) return 1
    if (da && !dbb) return -1
    return 0
  })

  // A section with a set in progress wins, then the newest with no set yet,
  // then the newest overall (all finished: shows the finished set)
  let pick = options[0]
  if (uid && options.length > 1) {
    const states = []
    for (const o of options) states.push(await selfServeSectionState(db, uid, o.section.id))
    pick = options[states.indexOf('open')] ?? options[states.indexOf('none')] ?? options[0]
  }
  return { canvasUser, course: pick.course, section: pick.section }
}

// True if the rater has a confirmed or published assignment in the session
// tied to this Canvas section — the same test requestSelfAssignment uses to
// say "already submitted".
// 'open': a set in progress (incl. a resit an admin issued after a finished
// set); 'finished': only finished sets; 'none': no set in this section.
// A section with a resit used to count as finished just because the first
// set was, so the rater was sent to another enrolled course and handed an
// unrelated new set there instead of the resit.
async function selfServeSectionState(db, uid, sectionId) {
  const sessionsSnap = await db.collection('sessions').where('canvasSectionId', '==', sectionId).limit(1).get()
  if (sessionsSnap.empty) return 'none'
  const existing = await db.collection('assignments')
    .where('raterId', '==', uid)
    .where('sessionId', '==', sessionsSnap.docs[0].id)
    .get()
  const docs = existing.docs.map(d => d.data())
  if (docs.some(a => a.status !== 'published' && !a.confirmedAt)) return 'open'
  return docs.length ? 'finished' : 'none'
}

// ── existing: canvasAuth ──────────────────────────────────────────────────────

exports.canvasAuth = onCall({ secrets: [CANVAS_CLIENT_SECRET] }, async (request) => {
  const { code, selfServe } = request.data
  if (!code) throw new HttpsError('invalid-argument', 'Missing OAuth code')

  const tokenRes = await fetch(`${CANVAS_URL}/login/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CANVAS_CLIENT_ID,
      client_secret: CANVAS_CLIENT_SECRET.value(),
      code,
      grant_type: 'authorization_code',
      redirect_uri: REDIRECT_URI,
    }),
  })

  if (!tokenRes.ok) {
    const body = await tokenRes.text()
    throw new HttpsError('unauthenticated', `Canvas token exchange failed: ${body}`)
  }

  const { access_token } = await tokenRes.json()

  // Note: /api/v1/users/self does NOT reliably return login_id/email — those
  // fields belong to the separate profile endpoint.
  const userRes = await fetch(`${CANVAS_URL}/api/v1/users/self/profile`, {
    headers: { Authorization: `Bearer ${access_token}` },
  })

  if (!userRes.ok) throw new HttpsError('internal', 'Failed to fetch Canvas user profile')

  const canvasUser = await userRes.json()

  // The access token is only needed for the profile lookup above — revoke it
  // immediately so Canvas doesn't accumulate a never-expiring "RaterSystem"
  // entry under Approved Integrations on every single SSO login. Best-effort:
  // a failed revoke shouldn't block sign-in.
  fetch(`${CANVAS_URL}/login/oauth2/token`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${access_token}` },
  }).catch(() => {})
  const email = (canvasUser.login_id || canvasUser.primary_email || '').toLowerCase().trim()

  if (!email) throw new HttpsError('internal', 'Could not determine email from Canvas profile')

  const db = admin.firestore()

  // A people doc is tied to its Canvas account by the Canvas user ID, which
  // never changes, rather than by email, which gets mistyped and corrected.
  // Docs written before the ID was stored are still found by email exactly as
  // before, and pick up the ID on that first sign-in.
  const canvasUserId = Number(canvasUser.id) || null
  const byId = canvasUserId
    ? await db.collection('people').where('canvasUserId', '==', canvasUserId).limit(1).get()
    : null
  const byEmail = await db.collection('people').where('email', '==', email).limit(1).get()

  let personId, personName, previousEmail

  if (byId && !byId.empty) {
    const personDoc = byId.docs[0]
    personId = personDoc.id
    personName = personDoc.data().name
    // Their Canvas login email has changed since we last saw them — follow it,
    // unless some other people doc already holds that address (two records for
    // one person is an admin's call to untangle, not something to paper over).
    if (personDoc.data().email !== email) {
      if (byEmail.empty) {
        previousEmail = personDoc.data().email
        await personDoc.ref.update({ email })
        await admin.auth().updateUser(personId, { email }).catch(() => {})
      } else {
        console.warn(`canvasAuth: people/${personId} is Canvas user ${canvasUserId} but ${email} belongs to people/${byEmail.docs[0].id}`)
      }
    }
  } else if (!byEmail.empty) {
    const personDoc = byEmail.docs[0]
    personId = personDoc.id
    personName = personDoc.data().name
    if (canvasUserId && !personDoc.data().canvasUserId) {
      await personDoc.ref.update({ canvasUserId })
    }
  } else if (selfServe) {
    // Failsafe for "Canvas Sync wasn't run before this person tried to take
    // their exam": auto-provision a trainee record, but only if they're
    // actively enrolled in one of our known rater/refresher courses
    // (config/canvas.courses — the same curated list Canvas Sync itself
    // uses), and only if nobody with a similar name already exists (that's
    // a possible-duplicate case for an admin to link manually, not something
    // to silently fork into two records).
    // (The allow-list check now lives in resolveActiveRaterSection.)
    const apiToken = await getCanvasToken()

    const resolved = await resolveActiveRaterSection(email, apiToken)
    if (!resolved) {
      throw new HttpsError('not-found', 'No RaterSystem account found for this Canvas user. Contact your administrator.')
    }

    const allPeople = await db.collection('people').get()
    const possibleDuplicate = allPeople.docs.find(d => namesLikelyMatch(d.data().name, resolved.canvasUser.name))
    if (possibleDuplicate) {
      throw new HttpsError('failed-precondition', 'It looks like you may already have an account under a different email. Contact your administrator to link it.')
    }

    personName = resolved.canvasUser.name
    const newPersonRef = db.collection('people').doc()
    await newPersonRef.set({
      name: personName,
      email,
      ...(canvasUserId ? { canvasUserId } : {}),
      role: 'trainee',
      status: 'active',
      createdVia: 'self_serve_auto',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    })
    personId = newPersonRef.id
  } else {
    throw new HttpsError('not-found', 'No RaterSystem account found for this Canvas user. Contact your administrator.')
  }

  try {
    await admin.auth().getUser(personId)
  } catch {
    let existingByEmail = await admin.auth().getUserByEmail(email).catch(() => null)
    // Their login may live under the address they had before it changed in
    // Canvas — keep them on that same login (and move it to the new address)
    // rather than minting a second one that owns none of their past work.
    if (!existingByEmail && previousEmail) {
      existingByEmail = await admin.auth().getUserByEmail(previousEmail).catch(() => null)
      if (existingByEmail) await admin.auth().updateUser(existingByEmail.uid, { email }).catch(() => {})
    }
    if (existingByEmail) {
      const token = await admin.auth().createCustomToken(existingByEmail.uid)
      return { token }
    }
    await admin.auth().createUser({
      uid: personId,
      email,
      displayName: personName,
    })
  }

  const token = await admin.auth().createCustomToken(personId)
  return { token }
})

// ── existing: canvasEnrollments ───────────────────────────────────────────────

// Bridges a RaterSystemNew admin's identity into the separate Benchmark Check
// Firebase project (lenguax-benchmark-32392) so benchmark_results/benchmark_flags
// reads can require request.auth != null instead of being world-readable.
exports.mintBenchmarkAdminToken = onCall({ secrets: [BENCHMARK_SERVICE_ACCOUNT_KEY] }, async (request) => {
  await assertAdmin(request)
  const benchmarkApp = getBenchmarkAdminApp()
  // The admin:true claim is what benchmark-project Firestore rules check to
  // distinguish an admin session from a centre account login.
  const token = await admin.auth(benchmarkApp).createCustomToken(request.auth.uid, { admin: true })
  return { token }
})

// Creates a centre login: a Firebase Auth user in the benchmark project plus
// its matching centre_accounts/{uid} doc, so an admin never has to do the
// manual Console + Firestore two-step described in the README by hand.
exports.createBenchmarkCentreAccount = onCall({ secrets: [BENCHMARK_SERVICE_ACCOUNT_KEY] }, async (request) => {
  await assertAdmin(request)
  const { email, password, centreId, centreName } = request.data
  if (!email || !password || !centreId || !centreName) {
    throw new HttpsError('invalid-argument', 'email, password, centreId, and centreName are all required')
  }
  if (password.length < 6) {
    throw new HttpsError('invalid-argument', 'Password must be at least 6 characters')
  }

  const benchmarkApp = getBenchmarkAdminApp()
  const benchmarkDb = admin.firestore(benchmarkApp)

  const existing = await benchmarkDb.collection('centre_accounts').where('centreId', '==', centreId).get()
  if (!existing.empty) {
    throw new HttpsError('already-exists', `centreId "${centreId}" is already in use by another account`)
  }

  const userRecord = await admin.auth(benchmarkApp).createUser({ email, password })
  await benchmarkDb.doc(`centre_accounts/${userRecord.uid}`).set({ centreId, centreName })
  return { uid: userRecord.uid }
})

exports.deleteBenchmarkCentreAccount = onCall({ secrets: [BENCHMARK_SERVICE_ACCOUNT_KEY] }, async (request) => {
  await assertAdmin(request)
  const { uid } = request.data
  if (!uid) throw new HttpsError('invalid-argument', 'uid is required')

  const benchmarkApp = getBenchmarkAdminApp()
  await admin.firestore(benchmarkApp).doc(`centre_accounts/${uid}`).delete()
  await admin.auth(benchmarkApp).deleteUser(uid).catch(() => {})   // account may already be gone
  return { ok: true }
})

// Sends one email via Resend and always logs a failure — including a bad
// HTTP status, which a bare fetch().catch() does NOT surface (fetch only
// rejects on network errors, so an invalid/revoked API key previously failed
// completely silently in every fire-and-forget notification email below).
// Returns whether it actually sent; callers that treat email as best-effort
// (not worth failing the whole request over) just log this, they don't throw.
async function sendResendEmail(payload) {
  const apiKey = RESEND_API_KEY.value()
  if (!apiKey) {
    console.error(`sendResendEmail: RESEND_API_KEY not configured, skipping send to ${payload.to}`)
    return false
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      console.error(`sendResendEmail: failed (${res.status}) sending to ${payload.to}: ${await res.text()}`)
      return false
    }
    return true
  } catch (err) {
    console.error(`sendResendEmail: network error sending to ${payload.to}`, err)
    return false
  }
}

// Creates a RaterSystem login: a Firebase Auth user in this project plus its
// matching people/{uid} doc, then emails a password-reset link so the person
// can set their own password — replaces the manual Console + Firestore +
// "send reset email" three-step process described in the README by hand.
// Works for any role (admin/senior_rater/trainee/examiner); Canvas SSO
// users still get provisioned automatically via canvasAuth/Canvas Sync and
// never need this, since they never set a password at all.
exports.invitePerson = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  await assertAdmin(request)
  const { name, email, role, canStandardize } = request.data
  if (!name || !email || !role) {
    throw new HttpsError('invalid-argument', 'name, email, and role are all required')
  }
  if (!['admin', 'senior_rater', 'trainee', 'examiner'].includes(role)) {
    throw new HttpsError('invalid-argument', 'Invalid role')
  }

  const db = admin.firestore()
  const dup = await db.collection('people').where('email', '==', email).limit(1).get()
  if (!dup.empty) throw new HttpsError('already-exists', 'A person with this email already exists')

  let userRecord
  try {
    userRecord = await admin.auth().createUser({ email, displayName: name })
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'This email is already registered in Firebase Auth')
    }
    throw new HttpsError('internal', 'Failed to create account')
  }

  await db.doc(`people/${userRecord.uid}`).set({
    name,
    email,
    role,
    status: 'active',
    canStandardize: !!canStandardize,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  })

  // The account + people doc above are the important part and are already
  // durably created — nothing past this point should throw and undo the
  // caller's success. generatePasswordResetLink can fail on its own (e.g. an
  // unauthorized continue-URI domain), so it's wrapped alongside the email
  // send rather than left to crash the whole call; either way the admin can
  // fall back to "Forgot password" on the login page, which doesn't need a
  // custom continue URL at all.
  let inviteEmailSent = false
  try {
    const resetLink = await admin.auth().generatePasswordResetLink(email, {
      url: 'https://lenguax.com/ratersystem/login',
    })
    inviteEmailSent = await sendResendEmail({
      from: 'RaterSystem <notifications@lenguax.com>',
      to: email,
      subject: 'Set your RaterSystem password',
      text: `Hello ${name},\n\nYou've been added to the Lenguax RaterSystem. You sign in with this email address: ${email}\n\nSet your password here:\n\n${resetLink}\n\nThen sign in at https://lenguax.com/ratersystem/login with this address and your new password. If the link has expired, use "Forgot password?" on that page.`,
    })
  } catch (err) {
    console.error('invitePerson: failed to generate invite link', err)
  }

  return { uid: userRecord.uid, inviteEmailSent }
})

// Keeps a person's sign-in email in step with their People record. Editing
// the email in the People drawer calls this first; it moves the Firebase
// Auth login (uid = people doc ID) to the new address, so they sign in and
// reset their password with the address the record shows. Records with no
// login of their own (no Auth user under that ID) are left to the drawer's
// Firestore write alone.
exports.setPersonEmail = onCall(async (request) => {
  await assertAdmin(request)
  const { personId, email } = request.data || {}
  if (!personId || !email) throw new HttpsError('invalid-argument', 'personId and email are required')

  const user = await admin.auth().getUser(personId).catch(() => null)
  if (!user) return { hasLogin: false, changed: false }
  if ((user.email || '').toLowerCase() === email.toLowerCase()) return { hasLogin: true, changed: false }

  const taken = await admin.auth().getUserByEmail(email).catch(() => null)
  if (taken && taken.uid !== personId) {
    throw new HttpsError('already-exists', 'That email is already the sign-in for another account. Link that account to this person instead (Firebase account, below).')
  }
  await admin.auth().updateUser(personId, { email })
  return { hasLogin: true, changed: true, previousEmail: user.email || null }
})

// For the bulk sign-in links page: which of these people already have a
// login (an Auth user under their people doc ID), and its email.
exports.signInStatus = onCall(async (request) => {
  await assertAdmin(request)
  const ids = (request.data?.personIds || []).filter(id => typeof id === 'string' && id)
  const out = {}
  for (let i = 0; i < ids.length; i += 100) {
    const { users } = await admin.auth().getUsers(ids.slice(i, i + 100).map(uid => ({ uid })))
    for (const u of users) out[u.uid] = { hasLogin: true, authEmail: u.email || null }
  }
  for (const id of ids) if (!out[id]) out[id] = { hasLogin: false, authEmail: null }
  return out
})

// Emails a person a link to set (or reset) their password, telling them which
// address they sign in with. For a record that has no login yet — e.g. a
// rater from years ago recorded only for their scores — it first creates
// one under the record's own ID, so their past scores and assignments stay
// theirs. If their login is still on an older address than the record's,
// it's moved to the record's first.
exports.sendSignInLink = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  await assertAdmin(request)
  const { personId } = request.data || {}
  if (!personId) throw new HttpsError('invalid-argument', 'personId is required')

  const snap = await admin.firestore().doc(`people/${personId}`).get()
  if (!snap.exists) throw new HttpsError('not-found', 'No such person')
  const { name, email } = snap.data()
  if (!email) throw new HttpsError('failed-precondition', 'This person has no email address')

  let created = false
  let movedFrom = null
  let user = await admin.auth().getUser(personId).catch(() => null)
  if (!user) {
    const taken = await admin.auth().getUserByEmail(email).catch(() => null)
    if (taken) {
      throw new HttpsError('already-exists', 'A separate login already uses this email. Link it to this person first (Firebase account, below).')
    }
    user = await admin.auth().createUser({ uid: personId, email, displayName: name || undefined })
    created = true
  } else if ((user.email || '').toLowerCase() !== email.toLowerCase()) {
    // The record's email was changed before edits moved the login with it —
    // the record wins, unless that address is someone else's login
    const taken = await admin.auth().getUserByEmail(email).catch(() => null)
    if (taken && taken.uid !== personId) {
      throw new HttpsError('already-exists', `${email} is already the sign-in for another account. Link that account to this person instead (Firebase account, below).`)
    }
    await admin.auth().updateUser(personId, { email })
    movedFrom = user.email || null
  }

  const resetLink = await admin.auth().generatePasswordResetLink(email, { url: 'https://lenguax.com/ratersystem/login' })
  const sent = await sendResendEmail({
    from: 'RaterSystem <notifications@lenguax.com>',
    to: email,
    subject: 'Your RaterSystem sign-in',
    text: `Hello${name ? ` ${name}` : ''},\n\nYou sign in to the Lenguax RaterSystem with this email address: ${email}\n\nSet your password here:\n\n${resetLink}\n\nThen sign in at https://lenguax.com/ratersystem/login with this address and your new password. If the link has expired, use "Forgot password?" on that page.`,
  })
  if (!sent) throw new HttpsError('internal', 'The email could not be sent. They can use "Forgot password?" on the login page with ' + email)
  return { created, movedFrom, email }
})

// ── actAsUser ────────────────────────────────────────────────────────────────
// "Act as" (like Canvas's masquerade): lets an admin see the app exactly as one
// person sees it. Returns a sign-in token for that person carrying an
// impersonatedBy claim; the client signs in with it in a separate tab whose
// sign-in lives only in that tab (see lib/firebase.ts), so the admin's own
// session is untouched. Every Firestore/Storage write rule and every function
// that changes data refuses a token with that claim, so the session can look
// but not change anything. Each use is recorded in actAsLog.
exports.actAsUser = onCall(async (request) => {
  await assertAdmin(request)
  const { personId } = request.data || {}
  if (!personId) throw new HttpsError('invalid-argument', 'personId is required')
  if (personId === request.auth.uid) throw new HttpsError('invalid-argument', 'That is you')

  const db = admin.firestore()
  const snap = await db.doc(`people/${personId}`).get()
  if (!snap.exists) throw new HttpsError('not-found', 'No such person')
  const person = snap.data()
  if (person.role === 'admin') {
    throw new HttpsError('failed-precondition', 'Admins see everything already, so there is nothing to view as another admin.')
  }
  // Signing in with a token for a uid that has no login would quietly create
  // one, with no email — which would then confuse sendSignInLink/canvasAuth.
  const user = await admin.auth().getUser(personId).catch(() => null)
  if (!user) {
    throw new HttpsError('failed-precondition', `${person.name || 'This person'} has no login yet, so there is nothing to view as them. They get one when they first sign in, or from "Email a sign-in link".`)
  }

  const adminSnap = await db.doc(`people/${request.auth.uid}`).get()
  const adminName = adminSnap.data()?.name || request.auth.token.email || request.auth.uid
  await db.collection('actAsLog').add({
    adminId: request.auth.uid,
    adminName,
    personId,
    personName: person.name || null,
    personRole: person.role || null,
    at: admin.firestore.FieldValue.serverTimestamp(),
  })

  const token = await admin.auth().createCustomToken(personId, {
    impersonatedBy: request.auth.uid,
    impersonatedByName: adminName,
  })
  return { token, name: person.name || null }
})

// Admin only (Canvas Sync, Canvas Audit). Had no auth check at all until
// 2026-12-08: anyone could list any Canvas course's students and emails
// through our API token.
exports.canvasEnrollments = onCall(async (request) => {
  await assertAdmin(request)
  const { courseId } = request.data
  if (!courseId) throw new HttpsError('invalid-argument', 'Missing courseId')

  const apiToken = await getCanvasToken()

  const users = []
  let url = `${CANVAS_URL}/api/v1/courses/${courseId}/enrollments?type[]=StudentEnrollment&per_page=100&include[]=email`

  while (url) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiToken}` } })
    if (!res.ok) throw new HttpsError('internal', `Canvas API error: ${res.status} ${res.statusText}`)

    const data = await res.json()
    for (const e of data) {
      if (e.user) {
        users.push({
          canvasId: e.user.id,
          name: e.user.name ?? '',
          email: (e.user.login_id || e.user.email || '').toLowerCase().trim(),
        })
      }
    }

    const link = res.headers.get('Link')
    const next = link?.match(/<([^>]+)>;\s*rel="next"/)
    url = next ? next[1] : null
  }

  const seen = new Set()
  return {
    users: users.filter(u => {
      if (seen.has(u.canvasId)) return false
      seen.add(u.canvasId)
      return true
    }),
  }
})

// ── canvasSections ────────────────────────────────────────────────────────────
// Returns active sections across the courses listed in config/canvas.courses
// (the same curated allow-list Canvas Sync and self-serve gating use), sorted
// newest first. Sections whose end_at is more than SECTION_END_GRACE_DAYS ago
// are excluded. Courses not in that curated list (e.g. master/template course
// copies) never appear here — add a course to config/canvas.courses to make
// it enrollable via the wizard.

exports.canvasSections = onCall(async (request) => {
  await assertTrainer(request)
  const apiToken = await getCanvasToken()

  const db = admin.firestore()
  const configSnap = await db.doc('config/canvas').get()
  const knownCourseIds = new Set((configSnap.data()?.courses || []).map(c => Number(c.id)))

  const courses = await canvasFetchAll(
    '/api/v1/courses?per_page=100&include[]=term',
    apiToken
  )

  // Sort courses newest first
  courses.sort((a, b) => {
    const da = a.start_at || a.created_at || null
    const db_ = b.start_at || b.created_at || null
    if (da && db_) return new Date(db_) - new Date(da)
    if (!da && db_) return 1
    if (da && !db_) return -1
    return a.name.localeCompare(b.name)
  })

  const cutoff = Date.now() - SECTION_END_GRACE_DAYS * 24 * 60 * 60 * 1000
  const sections = []

  for (const course of courses) {
    if (!knownCourseIds.has(course.id)) continue

    let courseSections
    try {
      courseSections = await canvasFetchAll(
        `/api/v1/courses/${course.id}/sections?per_page=100`,
        apiToken
      )
    } catch {
      continue // skip courses we can't read sections for
    }

    const courseDate = course.start_at
      ? new Date(course.start_at).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
      : course.term?.name || ''

    for (const section of courseSections) {
      if (section.end_at && new Date(section.end_at).getTime() < cutoff) continue

      sections.push({
        id: section.id,
        name: section.name,
        courseId: course.id,
        courseName: course.name,
        courseDate,
        courseStartAt: course.start_at || null,
        sectionStartAt: section.start_at || null,
        sectionEndAt: section.end_at || null,
        displayName: `${course.name} → ${section.name}`,
      })
    }
  }

  return { sections }
})

// ── canvasLookupUser ──────────────────────────────────────────────────────────
// Looks up a Canvas user by exact email. Returns the user if found, null if not.

exports.canvasLookupUser = onCall(async (request) => {
  await assertAdmin(request)
  const { email } = request.data
  if (!email) throw new HttpsError('invalid-argument', 'Missing email')

  const apiToken = await getCanvasToken()
  const res = await canvasFetch(
    `/api/v1/accounts/self/users?search_term=${encodeURIComponent(email)}&per_page=10`,
    apiToken
  )

  if (!res.ok) throw new HttpsError('internal', `Canvas API error: ${res.status}`)
  const users = await res.json()

  // search_term matches on name/email/login_id — filter to exact email match only
  const normalEmail = email.toLowerCase().trim()
  const match = users.find(u =>
    (u.login_id || '').toLowerCase() === normalEmail ||
    (u.email || '').toLowerCase() === normalEmail
  )

  if (!match) return { found: false }

  return {
    found: true,
    user: {
      canvasId: match.id,
      name: match.name,
      email: (match.login_id || match.email || '').toLowerCase().trim(),
    },
  }
})

// ── canvasUserSearch ──────────────────────────────────────────────────────────
// Searches Canvas users by name. Returns a list of possible matches.
// Used when email lookup fails — lets the admin pick the right person.

exports.canvasUserSearch = onCall(async (request) => {
  await assertAdmin(request)
  const { name } = request.data
  if (!name) throw new HttpsError('invalid-argument', 'Missing name')

  const apiToken = await getCanvasToken()
  const res = await canvasFetch(
    `/api/v1/accounts/self/users?search_term=${encodeURIComponent(name)}&per_page=20`,
    apiToken
  )

  if (!res.ok) throw new HttpsError('internal', `Canvas API error: ${res.status}`)
  const users = await res.json()

  return {
    users: users.map(u => ({
      canvasId: u.id,
      name: u.name,
      email: (u.login_id || u.email || '').toLowerCase().trim(),
    })),
  }
})

// ── canvasEnroll ──────────────────────────────────────────────────────────────
// Performs the full enrollment action after the wizard has resolved who the person is.
//
// Input:
//   canvasUserId?      — if provided, use this existing Canvas user
//   email              — used to create account if no canvasUserId
//   firstName          — used to create account if no canvasUserId
//   lastName           — used to create account if no canvasUserId
//   sectionId          — Canvas section to enroll in
//   sectionName?       — human-readable "Course → Section" label from the wizard's
//                        own section picker, stored on the log entry so
//                        EnrollmentLogPage shows something better than a bare
//                        Canvas section ID
//   updateEmail?       — if true, update the Canvas login email to `email`
//   concludeOldSection? — if true, conclude any existing student enrollments in the
//                         same course (other than the target section)
//   certification?     — if true, this person will take a certification set, so
//                         make sure they have a trainee `people` doc to SSO into
//                         (saves a separate Canvas Sync run). Teachers and other
//                         Canvas-only enrolments leave this off.
//   canvasEmail?       — the existing Canvas user's current login email; the
//                         people doc has to carry whatever Canvas will report at
//                         SSO, which is this rather than `email` unless the
//                         account was just created or had its email updated
//
// Returns: { canvasUserId, created, alreadyEnrolled, concludedSections, emailUpdated, person }
//   person — null unless `certification`; otherwise
//            { status: 'added' | 'exists' | 'possible_duplicate', name }

exports.canvasEnroll = onCall(async (request) => {
  await assertAdmin(request)
  const {
    canvasUserId: inputUserId,
    email,
    firstName,
    lastName,
    sectionId,
    sectionName,
    updateEmail = false,
    concludeOldSection = false,
    certification = false,
    canvasEmail,
  } = request.data

  if (!sectionId) throw new HttpsError('invalid-argument', 'Missing sectionId')
  if (!email) throw new HttpsError('invalid-argument', 'Missing email')

  const apiToken = await getCanvasToken()
  let canvasUserId = inputUserId
  let created = false
  let emailUpdated = false
  let concludedSections = []

  // ── 1. Create Canvas user if no existing ID provided ─────────────────────
  if (!canvasUserId) {
    if (!firstName || !lastName) throw new HttpsError('invalid-argument', 'Missing firstName or lastName for new user')

    const accountRes = await canvasFetch('/api/v1/accounts/self', apiToken)
    if (!accountRes.ok) throw new HttpsError('internal', 'Could not determine Canvas account ID')
    const account = await accountRes.json()
    const accountId = account.id

    const createRes = await canvasFetch(`/api/v1/accounts/${accountId}/users`, apiToken, {
      method: 'POST',
      body: JSON.stringify({
        user: {
          name: `${firstName} ${lastName}`.trim(),
          short_name: firstName,
          sortable_name: `${lastName}, ${firstName}`.trim(),
        },
        pseudonym: {
          unique_id: email,
          send_confirmation: true,
        },
      }),
    })

    if (!createRes.ok) {
      const body = await createRes.text()
      throw new HttpsError('internal', `Failed to create Canvas user: ${body}`)
    }

    const newUser = await createRes.json()
    canvasUserId = newUser.id
    created = true
  }

  // ── 2. Optionally update Canvas login email ───────────────────────────────
  if (updateEmail && !created) {
    const loginsRes = await canvasFetch(`/api/v1/users/${canvasUserId}/logins`, apiToken)
    if (loginsRes.ok) {
      const logins = await loginsRes.json()
      const login = logins[0]
      if (login) {
        const accountRes = await canvasFetch('/api/v1/accounts/self', apiToken)
        const account = await accountRes.json()
        const updateRes = await canvasFetch(
          `/api/v1/accounts/${account.id}/logins/${login.id}`,
          apiToken,
          {
            method: 'PUT',
            body: JSON.stringify({ login: { unique_id: email } }),
          }
        )
        emailUpdated = updateRes.ok
      }
    }
  }

  // ── 3. Optionally conclude old section enrollments in the same course ─────
  if (concludeOldSection) {
    const sectionRes = await canvasFetch(`/api/v1/sections/${sectionId}`, apiToken)
    if (sectionRes.ok) {
      const section = await sectionRes.json()
      const courseId = section.course_id

      const existingRes = await canvasFetch(
        `/api/v1/courses/${courseId}/enrollments?user_id=${canvasUserId}&type[]=StudentEnrollment&per_page=100`,
        apiToken
      )
      if (existingRes.ok) {
        const existing = await existingRes.json()
        for (const enrollment of existing) {
          if (enrollment.course_section_id !== sectionId) {
            const concludeRes = await canvasFetch(
              `/api/v1/courses/${courseId}/enrollments/${enrollment.id}?task=conclude`,
              apiToken,
              { method: 'DELETE' }
            )
            if (concludeRes.ok) concludedSections.push(enrollment.course_section_id)
          }
        }
      }
    }
  }

  // ── 4. Check if already enrolled in target section ────────────────────────
  const checkRes = await canvasFetch(
    `/api/v1/sections/${sectionId}/enrollments?user_id=${canvasUserId}&per_page=10`,
    apiToken
  )
  let alreadyEnrolled = false
  if (checkRes.ok) {
    const existing = await checkRes.json()
    alreadyEnrolled = existing.length > 0
  }

  // ── 5. Enroll in target section ───────────────────────────────────────────
  if (!alreadyEnrolled) {
    const enrollRes = await canvasFetch(`/api/v1/sections/${sectionId}/enrollments`, apiToken, {
      method: 'POST',
      body: JSON.stringify({
        enrollment: {
          user_id: canvasUserId,
          type: 'StudentEnrollment',
          enrollment_state: 'active',
        },
      }),
    })

    if (!enrollRes.ok) {
      const body = await enrollRes.text()
      throw new HttpsError('internal', `Enrollment failed: ${body}`)
    }
  }

  // ── 6. Optionally make sure they have a RaterSystem people doc ────────────
  // Same shape Canvas Sync writes, and the same no-silent-fork rule as
  // canvasAuth's self-serve auto-provisioning: a name-similar existing person
  // is left for an admin to link in Canvas Sync rather than duplicated.
  let person = null
  if (certification) {
    const db = admin.firestore()
    const loginEmail = ((created || emailUpdated ? email : canvasEmail) || email).toLowerCase().trim()
    const personName = [firstName, lastName !== firstName ? lastName : ''].filter(Boolean).join(' ').trim() || loginEmail

    const byEmail = await db.collection('people').where('email', '==', loginEmail).limit(1).get()
    if (!byEmail.empty) {
      person = { status: 'exists', name: byEmail.docs[0].data().name }
      if (!byEmail.docs[0].data().canvasUserId) await byEmail.docs[0].ref.update({ canvasUserId: Number(canvasUserId) })
    } else {
      const allPeople = await db.collection('people').get()
      const possibleDuplicate = allPeople.docs.find(d => namesLikelyMatch(d.data().name, personName))
      if (possibleDuplicate) {
        person = { status: 'possible_duplicate', name: possibleDuplicate.data().name }
      } else {
        await db.collection('people').doc().set({
          name: personName,
          email: loginEmail,
          canvasUserId: Number(canvasUserId),
          role: 'trainee',
          status: 'active',
          notes: '',
          createdVia: 'canvas_enroll',
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        })
        person = { status: 'added', name: personName }
      }
    }
  }

  // ── 7. Log to Firestore ───────────────────────────────────────────────────
  await writeEnrollmentLog({
    source: 'manual',
    email,
    name: [firstName, lastName !== firstName ? lastName : ''].filter(Boolean).join(' ').trim(),
    canvasUserId,
    sectionId,
    sectionName: sectionName || '',
    status: alreadyEnrolled ? 'already_enrolled' : created ? 'new_account' : 'enrolled',
    emailUpdated,
    concludedSections,
    certification,
    enrolledBy: request.auth.uid,
  })

  return { canvasUserId, created, alreadyEnrolled, concludedSections, emailUpdated, person }
})

// ── resendEnrollmentEmail ──────────────────────────────────────────────────────
// Re-sends the "welcome to your course" email for an entry in canvasEnrollmentLog —
// or, for someone who has never logged in to Canvas, an email carrying their
// personal "finish registration" link instead (see findCanvasRegistrationUrl).
// Ports the WordPress plugin's cce_send_enrollment_email/cce_get_email_wrapper
// template (canvas-cohort-enrollment.php) so this works from a single place for
// both WooCommerce-sourced and manually-enrolled entries — the WP plugin's own
// enrollment log only ever contains the former, so manual entries have nowhere
// else to trigger this from.

function enrollmentEmailHtml({ firstName, email, courseName, canvasUrl }) {
  const body = `
    <p>Hi${firstName ? ` ${firstName}` : ''},</p>
    <p>🎉 Welcome to ${courseName}!</p>
    <p>You have been successfully enrolled and can start learning immediately.</p>
    <div class="highlight">
      <p><strong>🚀 Access your course:</strong><br/><a href="${canvasUrl}">${canvasUrl}</a></p>
    </div>
    <p><strong>📚 What's next:</strong></p>
    <ul>
      <li>Log in with your email address (${email}) as your username</li>
      <li>First time, or forgotten your password? Click "Forgot Password?" on the login page and Canvas will email you a link to set one</li>
      <li>Complete your profile setup</li>
      <li>Start with the course introduction</li>
    </ul>
    <p><strong>💡 Need help?</strong><br/>Reply to this email and we will get back to you.</p>
    <p>Happy learning!<br/>The Lenguax Team</p>
  `
  return enrollmentEmailWrapper(body)
}

// For someone who has never logged in to Canvas: the welcome email above is no
// use to them, because they have no password yet. This carries the personal
// "finish registration" link Canvas issued for them instead.
function registrationEmailHtml({ firstName, loginId, courseName, registrationUrl }) {
  const body = `
    <p>Hi${firstName ? ` ${firstName}` : ''},</p>
    <p>You have been enrolled in ${courseName}.</p>
    <p>Before you can log in, you need to finish setting up your Canvas account by choosing a password.</p>
    <div class="highlight">
      <p><strong>🚀 Finish your registration:</strong><br/><a href="${registrationUrl}">${registrationUrl}</a></p>
    </div>
    <p><strong>📚 What's next:</strong></p>
    <ul>
      <li>Open the link above and choose a password</li>
      <li>From then on, log in with your email address (${loginId}) as your username</li>
      <li>Start with the course introduction</li>
    </ul>
    <p>This link is personal to you, so please don't forward it.</p>
    <p><strong>💡 Need help?</strong><br/>Reply to this email and we will get back to you.</p>
    <p>Happy learning!<br/>The Lenguax Team</p>
  `
  return enrollmentEmailWrapper(body)
}

function enrollmentEmailWrapper(body) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; }
        .email-container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .email-header { text-align: center; border-bottom: 2px solid #007cba; padding-bottom: 20px; margin-bottom: 20px; }
        .email-footer { text-align: center; border-top: 1px solid #ddd; padding-top: 20px; margin-top: 20px; font-size: 12px; color: #666; }
        .highlight { background: #f8f9fa; padding: 15px; border-left: 4px solid #007cba; margin: 15px 0; }
        a { color: #007cba; }
      </style>
    </head>
    <body>
      <div class="email-container">
        <div class="email-header"><h1>Lenguax</h1></div>
        <div class="email-content">${body}</div>
        <div class="email-footer">
          <p>This email was sent by <a href="https://lenguax.com">Lenguax</a></p>
        </div>
      </div>
    </body>
    </html>
  `
}

// Finds the "finish registration" link Canvas most recently emailed this user,
// by reading their sent notifications (what Admin Tools → View Notifications
// shows). Canvas exposes the link nowhere else. Returns null if none is on
// record. Needs the account's "admins can view notifications" setting and the
// API token's user to hold the "Notifications - view" permission; a refusal is
// surfaced rather than swallowed so the admin learns why.
async function findCanvasRegistrationUrl(canvasUserId, apiToken) {
  const res = await canvasFetch(`/api/v1/comm_messages?user_id=${canvasUserId}&per_page=50`, apiToken)
  if (res.status === 401 || res.status === 403) {
    throw new HttpsError(
      'failed-precondition',
      'This person has not finished registering, but Canvas refused to show their registration email. ' +
      'The Canvas API token\'s user needs the "Notifications - view" permission.'
    )
  }
  if (!res.ok) throw new HttpsError('internal', `Canvas could not list this person's emails (${res.status})`)

  const messages = await res.json()
  const linkPattern = new RegExp(`${CANVAS_URL}/register/[A-Za-z0-9]+`)
  const withLink = messages
    .map(m => ({ createdAt: m.created_at || '', url: (`${m.body || ''} ${m.html_body || ''}`.match(linkPattern) || [])[0] }))
    .filter(m => m.url)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return withLink.length ? withLink[0].url : null
}

exports.resendEnrollmentEmail = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  await assertAdmin(request)
  const { email, sectionId, name, canvasUserId } = request.data
  if (!email) throw new HttpsError('invalid-argument', 'Missing email')
  if (!sectionId) throw new HttpsError('invalid-argument', 'Missing sectionId')

  const apiToken = await getCanvasToken()

  let courseName = 'Your Course'
  try {
    const sectionRes = await canvasFetch(`/api/v1/sections/${sectionId}`, apiToken)
    if (sectionRes.ok) {
      const section = await sectionRes.json()
      const courseRes = await canvasFetch(`/api/v1/courses/${section.course_id}`, apiToken)
      if (courseRes.ok) {
        const course = await courseRes.json()
        courseName = course.name || courseName
      }
    }
  } catch (err) {
    console.error('resendEnrollmentEmail: failed to look up course name', err)
  }

  // Greet by the name Canvas holds for them. Manual log entries written before
  // `name` was stored have none, and the email's local part ("cortac") is not a
  // name, so with nothing better the greeting is left bare.
  let firstName = (name || '').trim().split(/\s+/)[0] || ''
  // The log entry keeps the address as typed on the day. If it has since been
  // corrected in Canvas, the Canvas login is the one that reaches the person
  // (and the one they log in with), so that wins.
  let recipient = email
  let neverLoggedIn = false
  if (canvasUserId) {
    try {
      const userRes = await canvasFetch(`/api/v1/users/${canvasUserId}?include[]=last_login`, apiToken)
      if (userRes.ok) {
        const user = await userRes.json()
        firstName = (user.short_name || user.name || '').trim().split(/\s+/)[0] || firstName
        if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user.login_id || '')) recipient = user.login_id
        neverLoggedIn = 'last_login' in user && !user.last_login
      }
    } catch (err) {
      console.error('resendEnrollmentEmail: failed to look up Canvas user', err)
    }
  }
  const canvasUrl = `${CANVAS_URL}/login/canvas`

  // Someone who has never logged in has no password, so what they need is
  // their registration link, not a pointer to the login page. If Canvas has no
  // such email on record any more, the welcome email still tells them how to
  // get a new one via "Forgot Password?".
  const registrationUrl = neverLoggedIn ? await findCanvasRegistrationUrl(canvasUserId, apiToken) : null
  const kind = registrationUrl ? 'registration' : 'welcome'

  const apiKey = RESEND_API_KEY.value()
  if (!apiKey) throw new HttpsError('failed-precondition', 'Email sending is not configured')

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'Lenguax <notifications@lenguax.com>',
      // The email invites a reply for help; notifications@ is not a mailbox anyone reads.
      reply_to: 'paul@lenguax.com',
      to: recipient,
      subject: registrationUrl
        ? `Finish your registration for ${courseName}`
        : `Welcome to ${courseName}! 🎓`,
      html: registrationUrl
        ? registrationEmailHtml({ firstName, loginId: recipient, courseName, registrationUrl })
        : enrollmentEmailHtml({ firstName, email: recipient, courseName, canvasUrl }),
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new HttpsError('internal', `Failed to send email: ${body}`)
  }

  return { sent: true, kind, to: recipient, neverLoggedIn }
})

// ── requestSelfAssignment ──────────────────────────────────────────────────────
// Called right after a Canvas SSO login flagged as a self-serve exam request
// (see the `state=self_serve` param round-tripped through the OAuth flow).
// Resolves the caller's active Canvas section, finds-or-creates the matching
// RaterSystem session, and builds them a 4-test assignment.
//
// Selection mirrors AutoAssignPage's pickTests(): unseen-by-this-rater tests,
// spread across difficulty tiers, with a preference for a well-known anchor
// test (calibrated + seen by >= WELL_KNOWN_RATER_THRESHOLD distinct raters).

// Fisher-Yates shuffle — used to break ties among equally-eligible tests so
// two trainees with identical (empty) scoring history don't get an identical
// assignment.
function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Prefers whichever candidates have been assigned least often within this
// specific cohort so far, breaking ties (including the common "nobody in
// this section has this test yet" tie) with a random pick.
function pickLeastUsed(candidates, cohortFreq) {
  if (candidates.length === 0) return null
  const minFreq = Math.min(...candidates.map(t => cohortFreq.get(t.id) ?? 0))
  const leastUsed = candidates.filter(t => (cohortFreq.get(t.id) ?? 0) === minFreq)
  return shuffle(leastUsed)[0]
}

function pickSelfServeTests({ pool, seenTestIds, raterCountByTest, cohortFreq }) {
  const chosen = []
  const unseen = pool.filter(t => !seenTestIds.has(t.id))

  const calibratedUnseen = unseen
    .filter(t => t.canonicalDifficulty != null)
    .sort((a, b) => (a.canonicalDifficulty ?? 0) - (b.canonicalDifficulty ?? 0))

  const wellCalibrated = [...calibratedUnseen]
    .filter(t => t.canonicalSE != null)
    .sort((a, b) => (a.canonicalSE ?? 99) - (b.canonicalSE ?? 99))

  const popularWellCalibrated = wellCalibrated.filter(
    t => (raterCountByTest.get(t.id) ?? 0) >= WELL_KNOWN_RATER_THRESHOLD
  )

  // Anchor: prefer one this cohort hasn't already been given, among the
  // best-calibrated few — not deterministically the single lowest-SE test,
  // which would otherwise be handed to everyone in the section.
  const anchorPool = (popularWellCalibrated.length ? popularWellCalibrated : wellCalibrated).slice(0, 5)
  const anchor = pickLeastUsed(anchorPool, cohortFreq)
  if (anchor) chosen.push(anchor)

  const excluded = new Set(chosen.map(t => t.id))
  function pickFrom(candidates) {
    return pickLeastUsed(candidates.filter(t => !excluded.has(t.id)), cohortFreq)
  }

  const remaining = SELF_SERVE_TESTS_PER_RATER - chosen.length
  const n = calibratedUnseen.length
  const third = Math.max(1, Math.floor(n / 3))
  const tiers = [
    calibratedUnseen.slice(0, third),
    calibratedUnseen.slice(third, 2 * third),
    calibratedUnseen.slice(2 * third),
    unseen.filter(t => t.canonicalDifficulty == null),
    unseen,
  ]

  let filled = 0
  let attempt = 0
  while (filled < remaining && attempt < tiers.length * 4) {
    const pick = pickFrom(tiers[attempt % tiers.length])
    if (pick) {
      chosen.push(pick)
      excluded.add(pick.id)
      filled++
    }
    attempt++
  }

  return chosen
}

exports.requestSelfAssignment = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
  assertNotActingAs(request)
  const db = admin.firestore()
  const uid = request.auth.uid

  const personSnap = await db.collection('people').doc(uid).get()
  if (!personSnap.exists) throw new HttpsError('not-found', 'No RaterSystem account found for this user')
  const person = personSnap.data()
  if (!person.email) throw new HttpsError('failed-precondition', 'No email on file for this account')

  const apiToken = await getCanvasToken()

  // ── 1–2. Resolve Canvas identity + their active section enrollment ────────
  const resolved = await resolveActiveRaterSection(person.email, apiToken, { uid })
  if (!resolved) {
    throw new HttpsError('failed-precondition', 'Not currently enrolled in an active course section. Contact your administrator.')
  }
  const { course, section } = resolved
  const sectionId = section.id

  // ── 3. Find-or-create the RaterSystem session for this section ───────────
  const sessionsSnap = await db.collection('sessions').where('canvasSectionId', '==', sectionId).limit(1).get()
  let sessionId, sessionName
  if (!sessionsSnap.empty) {
    sessionId = sessionsSnap.docs[0].id
    sessionName = sessionsSnap.docs[0].data().name
  } else {
    sessionName = `${course.name} — ${section.name}`
    const newSession = await db.collection('sessions').add({
      name: sessionName,
      type: 'rater_course',
      status: 'open',
      canvasSectionId: sectionId,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    })
    sessionId = newSession.id
  }

  // ── 4. Idempotency — one self-serve set per rater per section ─────────────
  // An assignment still in progress is reopened. Once the rater has confirmed
  // (or it's been published) the link must NOT hand out a fresh set — it used
  // to as soon as the first one was published. A resit in the same section is
  // an admin decision: create the assignment by hand and this link opens it.
  const existingSnap = await db.collection('assignments')
    .where('raterId', '==', uid)
    .where('sessionId', '==', sessionId)
    .get()
  const inProgress = existingSnap.docs.find(d => d.data().status !== 'published' && !d.data().confirmedAt)
  if (inProgress) return { assignmentId: inProgress.id }
  if (!existingSnap.empty) {
    // A finished set stays viewable (read-only) until it's published, with
    // or without feedback — same rule as isReviewable() in
    // src/features/scoring/PreviousSetReview.tsx. The
    // client opens the most recent one instead of the "already submitted"
    // card.
    const ms = t => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0)
    const viewable = existingSnap.docs
      .filter(d => {
        const a = d.data()
        if ((a.category ?? 'rater_course') !== 'rater_course') return false
        return Boolean(a.confirmedAt) && a.status !== 'published'
      })
      .sort((x, y) => ms(y.data().confirmedAt) - ms(x.data().confirmedAt))
    return {
      assignmentId: existingSnap.docs[0].id,
      completed: true,
      sessionName,
      reviewAssignmentId: viewable[0]?.id ?? null,
    }
  }

  // ── 5–6. Pick the tests and create the assignment ─────────────────────────
  const assignmentId = await createSelfServeAssignment(db, {
    raterId: uid, raterName: person.name, sessionId, sessionName,
  })
  return { assignmentId }
})

// Only rater_course tests may go into a certification exam. A positive
// match on purpose — excluding named categories would let any new one (e.g.
// 'training' course audio) leak into exams. Mirrors src/lib/testPool.ts.
function isExamPoolTest(t) {
  return (t.category ?? 'rater_course') === 'rater_course'
}

// Picks a balanced 4-test set for one rater in one section's session and
// writes it as a `source: 'self_serve'` assignment. Shared by the trainee's
// own /take-test link (requestSelfAssignment) and an admin issuing a resit
// (issueSelfServeResit).
async function createSelfServeAssignment(db, { raterId, raterName, sessionId, sessionName, notes = '', requireFullSet = false }) {
  const [testsSnap, scoresSnap, sessionAssignmentsSnap] = await Promise.all([
    db.collection('test_bank').get(),
    db.collection('scores').get(),
    db.collection('assignments').where('sessionId', '==', sessionId).get(),
  ])
  const pool = testsSnap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(t => t.status === 'active' && !t.excludeFromPool && isExamPoolTest(t))

  const seenTestIds = new Set()
  const ratersByTest = new Map()
  scoresSnap.docs.forEach(d => {
    const s = d.data()
    if (s.raterId === raterId) seenTestIds.add(s.testDocId)
    if (!ratersByTest.has(s.testDocId)) ratersByTest.set(s.testDocId, new Set())
    ratersByTest.get(s.testDocId).add(s.raterId)
  })
  const raterCountByTest = new Map([...ratersByTest].map(([id, set]) => [id, set.size]))

  // How many times each test has already been handed out within this same
  // section/cohort — anyone's assignment, self-serve or admin-built — so
  // different trainees in the same section fan out across the test bank
  // rather than converging on the same handful of tests.
  const cohortFreq = new Map()
  sessionAssignmentsSnap.docs.forEach(d => {
    const a = d.data()
    for (const testDocId of a.testDocIds ?? []) {
      cohortFreq.set(testDocId, (cohortFreq.get(testDocId) ?? 0) + 1)
      // Anything this rater was already given here counts as seen, scored or
      // not — a resit must be four recordings they haven't had before.
      if (a.raterId === raterId) seenTestIds.add(testDocId)
    }
  })

  const tests = pickSelfServeTests({ pool, seenTestIds, raterCountByTest, cohortFreq })
  if (requireFullSet && tests.length < SELF_SERVE_TESTS_PER_RATER) {
    throw new HttpsError('failed-precondition', `Only ${tests.length} unseen test(s) left in the pool for this rater — not enough for a full set.`)
  }

  const assignRef = await db.collection('assignments').add({
    raterId,
    raterName,
    sessionId,
    sessionName,
    testDocIds: tests.map(t => t.id),
    status: 'pending',
    source: 'self_serve',
    notes,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  })
  return assignRef.id
}

// ── issueSelfServeResit ───────────────────────────────────────────────────────
// Admin-only. Gives a rater who has already completed a self-serve set a
// fresh one in the same session (requestSelfAssignment deliberately won't —
// see its step 4). The rater's /take-test link then opens the new set.

exports.issueSelfServeResit = onCall(async (request) => {
  await assertAdmin(request)
  const db = admin.firestore()
  const { assignmentId } = request.data ?? {}
  if (!assignmentId) throw new HttpsError('invalid-argument', 'assignmentId is required')

  const snap = await db.collection('assignments').doc(assignmentId).get()
  if (!snap.exists) throw new HttpsError('not-found', 'Assignment not found')
  const prev = snap.data()

  const existingSnap = await db.collection('assignments')
    .where('raterId', '==', prev.raterId)
    .where('sessionId', '==', prev.sessionId)
    .get()
  const inProgress = existingSnap.docs.find(d => d.data().status !== 'published' && !d.data().confirmedAt)
  if (inProgress) {
    throw new HttpsError('failed-precondition', `${prev.raterName} already has a set in progress for this event.`)
  }

  const newId = await createSelfServeAssignment(db, {
    raterId: prev.raterId,
    raterName: prev.raterName,
    sessionId: prev.sessionId,
    sessionName: prev.sessionName,
    notes: 'Resit',
    requireFullSet: true,
  })
  return { assignmentId: newId }
})

// Where submission alerts go when config/canvas.notificationEmail is blank.
const DEFAULT_NOTIFICATION_EMAIL = 'paul@lenguax.com'

// ── notifySelfServeSubmission ──────────────────────────────────────────────────
// Fires when a rater explicitly confirms their scores (not just when the 4th
// test is saved — `status` flips to 'submitted' at that point, but the rater
// can still review/change answers until they hit "confirm"). Despite the name
// (kept so the deployed function isn't orphaned) this covers every
// non-standardization assignment, self-serve or admin-created;
// standardization has its own function below.

exports.notifySelfServeSubmission = onDocumentUpdated(
  { document: 'assignments/{assignmentId}', secrets: [RESEND_API_KEY] },
  async (event) => {
    const before = event.data.before.data()
    const after = event.data.after.data()

    if ((after.category ?? 'rater_course') === 'standardization') return
    if (before.confirmedAt || !after.confirmedAt) return

    const db = admin.firestore()
    const configSnap = await db.doc('config/canvas').get()
    const notificationEmail = configSnap.data()?.notificationEmail || DEFAULT_NOTIFICATION_EMAIL
    const selfServe = after.source === 'self_serve'

    await sendResendEmail({
      from: 'RaterSystem <notifications@lenguax.com>',
      to: notificationEmail,
      subject: `${selfServe ? 'Self-serve submission' : 'Assignment submission'} — ${after.raterName}`,
      text: `${after.raterName} has confirmed their ${selfServe ? 'self-serve rater exam' : 'scores'} for "${after.sessionName}".\n\nReview it here: https://lenguax.com/ratersystem/assignments/${event.params.assignmentId}`,
    })
  }
)

// ── archivePublishedReview ────────────────────────────────────────────────────
// A published certification set is closed to its rater (getAssignmentTests,
// isReviewable() in PreviousSetReview.tsx), but they can still read their
// own assignment doc. So its released feedback moves to an admin-only
// archive, or the indicators could be kept to compare notes on. Covers every
// way a set gets published (Publish button, assignment drawer).
exports.archivePublishedReview = onDocumentWritten('assignments/{assignmentId}', async (event) => {
  const after = event.data.after.exists ? event.data.after.data() : null
  if (!after || after.status !== 'published' || !after.review) return
  if ((after.category ?? 'rater_course') !== 'rater_course') return
  const db = admin.firestore()
  const batch = db.batch()
  batch.set(db.collection('assignment_review_archive').doc(event.params.assignmentId), {
    review: after.review,
    raterId: after.raterId ?? null,
    raterName: after.raterName ?? null,
    sessionName: after.sessionName ?? null,
    archivedAt: admin.firestore.FieldValue.serverTimestamp(),
  })
  batch.update(event.data.after.ref, { review: admin.firestore.FieldValue.delete() })
  await batch.commit()
})

// ── notifyStandardizationSubmission ────────────────────────────────────────────
// Same shape as notifySelfServeSubmission above, but for standardization
// assignments (examiners don't have a `source: 'self_serve'` — every
// standardization assignment is admin-created — so this keys off `category`
// instead). Reuses the same `config/canvas.notificationEmail` admin address;
// split into its own config field later if a different recipient is ever needed.

exports.notifyStandardizationSubmission = onDocumentUpdated(
  { document: 'assignments/{assignmentId}', secrets: [RESEND_API_KEY] },
  async (event) => {
    const before = event.data.before.data()
    const after = event.data.after.data()

    if ((after.category ?? 'rater_course') !== 'standardization') return
    if (before.confirmedAt || !after.confirmedAt) return

    const db = admin.firestore()
    const configSnap = await db.doc('config/canvas').get()
    const notificationEmail = configSnap.data()?.notificationEmail || DEFAULT_NOTIFICATION_EMAIL

    await sendResendEmail({
      from: 'RaterSystem <notifications@lenguax.com>',
      to: notificationEmail,
      subject: `Standardization submission — ${after.raterName}`,
      text: `${after.raterName} has confirmed their standardization scores for "${after.sessionName}".\n\nReview it here: https://lenguax.com/ratersystem/assignments/${event.params.assignmentId}`,
    })
  }
)

// ── enrollmentWebhook ─────────────────────────────────────────────────────────
// HTTP endpoint called by the WordPress plugin after each enrollment attempt.
// Validates a shared secret then writes the event to canvasEnrollmentLog.

// ── canvasSectionEnrollments ──────────────────────────────────────────────────
// Fetches students enrolled in a specific section (not the whole course).
// Used by the section membership audit.

exports.canvasSectionEnrollments = onCall(async (request) => {
  await assertTrainer(request)
  const { sectionId } = request.data
  if (!sectionId) throw new HttpsError('invalid-argument', 'Missing sectionId')

  const apiToken = await getCanvasToken()
  const users = await canvasFetchAll(
    `/api/v1/sections/${sectionId}/enrollments?type[]=StudentEnrollment&per_page=100&include[]=email`,
    apiToken
  )

  const seen = new Set()
  return {
    users: users
      .filter(e => e.user)
      .map(e => ({
        canvasId: e.user.id,
        name: e.user.name ?? '',
        email: (e.user.login_id || e.user.email || '').toLowerCase().trim(),
      }))
      .filter(u => {
        if (seen.has(u.canvasId)) return false
        seen.add(u.canvasId)
        return true
      }),
  }
})

// ── enrollmentWebhook ─────────────────────────────────────────────────────────
exports.enrollmentWebhook = onRequest(
  { secrets: [WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method not allowed')
      return
    }

    const secret = req.headers['x-webhook-secret']
    if (!secret || secret !== WEBHOOK_SECRET.value()) {
      res.status(401).send('Unauthorized')
      return
    }

    const { email, name, canvasUserId, sectionId, sectionName, status, orderId } = req.body

    if (!email || !status) {
      res.status(400).send('Missing required fields')
      return
    }

    try {
      await writeEnrollmentLog({
        source: 'woocommerce',
        email,
        name: name || '',
        canvasUserId: canvasUserId || null,
        sectionId: sectionId || null,
        sectionName: sectionName || '',
        status,
        orderId: orderId || null,
      })
      res.status(200).json({ ok: true })
    } catch (err) {
      console.error('enrollmentWebhook error:', err)
      res.status(500).send('Internal error')
    }
  }
)

// ── reportStorylineEvent ────────────────────────────────────────────────────
// The exported Storyline player's only channel back to us — player-src/ is a
// standalone bundle with no Firebase SDK/session (see dataSource.ts), so this
// is a plain unauthenticated fetch straight from an examiner's browser at a
// random test centre. No auth check is possible (nowhere to hold a secret);
// it's shaped-input-only, matching the already-public nature of the exported
// player.
//
// Two request shapes are accepted:
//   • { events: [ { event, runId, playerBuild, clientTs, ...context, data } ] }
//     — the current telemetry batch from player-src/shared/telemetry.ts. The
//     player emits a broad stream (session_start, slide_view, audio_play/
//     ended, checklist toggles, connectivity, accept/reject/finish, …); we
//     store all of it in storyline_events and let the rules below decide what,
//     if anything, is worth an email. Adding a new event name never needs a
//     player change on our side — only re-export of the tests that emit it.
//   • { type: 'violation' | 'completed', subtype, ...context, details }
//     — the legacy single-event shape from players exported before the batch
//     endpoint. Normalised to one event ('completed' → test_finished,
//     'violation' → its subtype) and handled identically from there.
//
// Email routing: config/storyline (separate from config/canvas's own
// notificationEmail) carries `notificationEmail` (ops) and `complianceEmail`.
// STORYLINE_EMAIL_RULES maps an event name to which of those inboxes it
// reaches; anything not in the map is stored only. Either address may be
// unset (skipped); with neither set, or no API key, events are still logged.
const STORYLINE_EMAIL_RULES = {
  test_finished:           ['ops'],
  test_rejected:           ['ops'],
  audio_replay_limit:      ['ops', 'compliance'],
  candidate_window_closed: ['ops', 'compliance'],
  connectivity_online:     ['ops'],
  connectivity_dropped:    ['ops'], // legacy name for the same concern
}

// ── Abuse limits (2026-12-08) ────────────────────────────────────────────────
// This endpoint is public (the exported player can't hold a secret), so cap
// what one caller can do. The per-IP request limit is deliberately generous:
// each player window posts every 15 s and a centre may run several exams
// behind one IP. The hard limits are on email, the part that could be
// turned against our inboxes.
const EVENT_STR_MAX = 300            // per context string
const EVENT_DATA_MAX = 4000          // JSON chars per event's data
const EVENT_IP_LIMIT = 600           // requests per IP per window
const EVENT_IP_WINDOW_MS = 10 * 60 * 1000
const EVENT_EMAILS_PER_REQUEST = 5
const EVENT_EMAILS_PER_HOUR = 60     // email-sending requests per hour, all callers (≤5 emails each)

const clip = (v) => (typeof v === 'string' && v ? v.slice(0, EVENT_STR_MAX) : null)
const clipData = (d) => {
  if (!d || typeof d !== 'object') return null
  const json = JSON.stringify(d)
  return json.length <= EVENT_DATA_MAX ? d : { truncated: true, preview: json.slice(0, EVENT_DATA_MAX) }
}

// Fixed-window counter in Firestore; true if this call is within `limit`.
async function underLimit(db, docId, limit, windowMs) {
  const ref = db.collection('rate_limits').doc(docId)
  return db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data()
    const now = Date.now()
    if (!cur || now - cur.windowStart >= windowMs) {
      tx.set(ref, { count: 1, windowStart: now })
      return true
    }
    if (cur.count >= limit) return false
    tx.update(ref, { count: cur.count + 1 })
    return true
  })
}

function callerIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return fwd || req.ip || 'unknown'
}

function normalizeStorylineEvents(body) {
  const ctx = (e) => ({
    testDisplayName: clip(e.testDisplayName),
    centreName: clip(e.centreName),
    testNumber: clip(typeof e.testNumber === 'number' ? String(e.testNumber) : e.testNumber),
    examinerName: clip(e.examinerName),
    candidateName: clip(e.candidateName),
    ungated: typeof e.ungated === 'boolean' ? e.ungated : null,
    hasLiveContent: typeof e.hasLiveContent === 'boolean' ? e.hasLiveContent : null,
  })
  if (Array.isArray(body.events)) {
    return body.events
      .filter((e) => e && typeof e.event === 'string')
      .slice(0, 300)
      .map((e) => ({
        event: e.event.slice(0, 64),
        runId: clip(e.runId),
        playerBuild: clip(e.playerBuild),
        clientTs: e.clientTs || null,
        ...ctx(e),
        data: clipData(e.data),
      }))
  }
  const { type, subtype } = body
  if (type === 'violation' || type === 'completed') {
    return [{
      event: type === 'completed' ? 'test_finished' : (clip(subtype) || 'violation').slice(0, 64),
      runId: null,
      playerBuild: 'legacy',
      clientTs: null,
      ...ctx(body),
      data: body.details ? clipData({ details: body.details }) : null,
    }]
  }
  return null
}

exports.reportStorylineEvent = onRequest(
  { secrets: [RESEND_API_KEY], cors: true },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method not allowed')
      return
    }

    const events = normalizeStorylineEvents(req.body || {})
    if (!events || events.length === 0) {
      res.status(400).send('No valid events')
      return
    }

    const db = admin.firestore()
    try {
      const ipKey = 'storyline_ip_' + crypto.createHash('sha256').update(callerIp(req)).digest('hex').slice(0, 32)
      if (!(await underLimit(db, ipKey, EVENT_IP_LIMIT, EVENT_IP_WINDOW_MS))) {
        res.status(429).send('Too many requests')
        return
      }
    } catch (err) {
      // A limiter failure must not drop real exam telemetry
      console.error('reportStorylineEvent: rate limit check failed', err)
    }

    try {
      const writer = db.batch()
      for (const e of events) {
        writer.set(db.collection('storyline_events').doc(), {
          ...e,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        })
      }
      await writer.commit()
    } catch (err) {
      console.error('reportStorylineEvent: failed to log events', err)
      res.status(500).send('Internal error')
      return
    }

    try {
      const emailable = events
        .filter((e) => STORYLINE_EMAIL_RULES[e.event])
        .slice(0, EVENT_EMAILS_PER_REQUEST)
      if (emailable.length > 0 && !(await underLimit(db, 'storyline_emails_global', EVENT_EMAILS_PER_HOUR, 60 * 60 * 1000))) {
        console.warn('reportStorylineEvent: hourly email cap reached; events logged, no email sent')
      } else if (emailable.length > 0) {
        const cfg = (await db.doc('config/storyline').get()).data() || {}
        const addr = { ops: cfg.notificationEmail, compliance: cfg.complianceEmail }
        // One email per recipient so ops and compliance never see each
        // other's address and one bad address can't block the other.
        await Promise.all(emailable.flatMap((e) => {
          const tos = [...new Set(STORYLINE_EMAIL_RULES[e.event].map((r) => addr[r]).filter(Boolean))]
          const testLabel = e.testDisplayName || 'Unknown test'
          const isCompletion = e.event === 'test_finished'
          const subject = isCompletion
            ? `Test completed — ${testLabel}`
            : `Test event — ${testLabel} (${e.event})`
          const extra = e.data && e.data.details ? `\n\n${e.data.details}` : ''
          const text = `${isCompletion ? 'A test was completed.' : `Reported: ${e.event}.`}\n\n`
            + `Test: ${e.testDisplayName || '—'}\nCentre: ${e.centreName || '—'}\n`
            + `Test number: ${e.testNumber || '—'}\nExaminer: ${e.examinerName || '—'}\n`
            + `Candidate: ${e.candidateName || '—'}${extra}`
          return tos.map((to) =>
            sendResendEmail({ from: 'RaterSystem <notifications@lenguax.com>', to, subject, text }),
          )
        }))
      }
    } catch (err) {
      // Never fail the request over email — events are already logged.
      console.error('reportStorylineEvent: email pass failed', err)
    }

    res.status(200).json({ ok: true })
  }
)

// Ported copy of src/features/storyline/formatTestDisplayName.ts (kept in
// sync manually like resolveItems.js — this is a separate CommonJS deploy
// that can't import from the Vite app bundle). Drops the Test name when it
// shares a leading run of words with the Version label, since showing both
// then just repeats itself on the accept/reject splash slide.
function formatTestDisplayName(testName, versionLabel) {
  const test = (testName ?? '').trim()
  const version = (versionLabel ?? '').trim()
  if (!test) return version
  if (!version) return test

  const testWords = test.toLowerCase().split(/\s+/)
  const versionWords = version.toLowerCase().split(/\s+/)
  let shared = 0
  while (shared < testWords.length && shared < versionWords.length && testWords[shared] === versionWords[shared]) {
    shared++
  }
  return shared > 0 ? version : `${test}: ${version}`
}

// ── getStorylineLiveContent ──────────────────────────────────────────────
// Called by examiner.ts at boot, for exported Versions with
// versionType === 'live' only (see flags.json's liveContentId, set by
// exportStorylineVersion() in exportStoryline.ts) — lets an admin's edit to
// a Test's shared template wording or a Part's content apply to every
// already-deployed live exam immediately, without a re-Publish/re-Export/
// re-upload cycle. Backup and Practice exports never carry a
// liveContentId, so they never call this — fully static, exactly as
// before this function existed.
//
// Same "no real auth possible" situation as reportStorylineEvent above
// (browser at a random test centre) — gated only by requiring the exact
// Firestore Version id (a random ~20-char auto-ID, only ever embedded
// inside that specific exam's own already-access-controlled zip) plus the
// versionType/status checks below. A deliberate, accepted narrowing of
// confidentiality versus the PHP session/booking-hash gate examiner.php
// itself provides — see /home/paul/.claude/plans/deep-wibbling-flurry.md
// for the full reasoning; do not "fix" this by adding a secret that a
// client-side fetch can't safely hold anyway.
//
// Returns only examinerText/notes per resolved item id — deliberately not
// the full StorylineItem (which would include live Firebase Storage URLs
// in .media, not the zip's bundled relative media/ paths). This makes it
// structurally impossible for the player's merge step to accidentally pull
// in live media and quietly break offline-resilience for images/audio,
// which must stay bundled/static even for Live Versions.
//
// A missing referenced doc (template/test/any of the 4 Parts) is treated
// as a hard failure, not a partial resolve — a partial result would be
// silently *wrong* text, worse than the client's safe fallback to its
// bundled static snapshot. An inactive/backup/archived-but-still-existing
// Part is NOT an error: those flags govern future selection eligibility,
// not whether an already-assigned reference still resolves.
exports.getStorylineLiveContent = onRequest(
  { cors: true, maxInstances: 10 },
  async (req, res) => {
    if (req.method !== 'GET') {
      res.status(405).send('Method not allowed')
      return
    }

    const versionId = req.query.versionId
    if (!versionId || typeof versionId !== 'string') {
      res.status(400).send('Missing versionId')
      return
    }

    const db = admin.firestore()
    try {
      const versionSnap = await db.collection('storyline_versions').doc(versionId).get()
      if (!versionSnap.exists) {
        res.status(404).send('Not found')
        return
      }
      const version = versionSnap.data()
      if ((version.versionType ?? 'live') !== 'live' || version.status !== 'published') {
        res.status(404).send('Not found')
        return
      }

      const partIds = version.partRefs ?? {}
      const [testSnap, templateSnap, part1Snap, part2Snap, part3Snap, part4Snap] = await Promise.all([
        db.collection('storyline_tests').doc(version.testId).get(),
        db.collection('storyline_template').doc('current').get(),
        partIds[1] ? db.collection('storyline_parts').doc(partIds[1]).get() : Promise.resolve(null),
        partIds[2] ? db.collection('storyline_parts').doc(partIds[2]).get() : Promise.resolve(null),
        partIds[3] ? db.collection('storyline_parts').doc(partIds[3]).get() : Promise.resolve(null),
        partIds[4] ? db.collection('storyline_parts').doc(partIds[4]).get() : Promise.resolve(null),
      ])

      const partSnaps = { 1: part1Snap, 2: part2Snap, 3: part3Snap, 4: part4Snap }
      const missing = []
      if (!testSnap.exists) missing.push(`storyline_tests/${version.testId}`)
      if (!templateSnap.exists) missing.push('storyline_template/current')
      for (const n of [1, 2, 3, 4]) {
        if (partIds[n] && !partSnaps[n].exists) missing.push(`storyline_parts/${partIds[n]}`)
      }
      if (missing.length > 0) {
        console.error(`getStorylineLiveContent: missing referenced doc(s) for version ${versionId}:`, missing)
        res.status(404).send('Not found')
        return
      }

      const test = testSnap.data()
      const template = templateSnap.data()
      const parts = {}
      for (const n of [1, 2, 3, 4]) {
        if (partIds[n]) parts[n] = { slotContent: partSnaps[n].data().slotContent }
      }

      const resolved = resolveItems(
        template.slides,
        test.variables,
        version.slotContent ?? {},
        parts,
        formatTestDisplayName(test.name, version.versionLabel),
      )

      const items = resolved.map(item => ({
        id: item.id,
        examinerText: item.examinerText,
        notes: item.notes ?? null,
      }))

      res.set('Cache-Control', 'no-store')
      res.status(200).json({ items })
    } catch (err) {
      console.error('getStorylineLiveContent error:', err)
      res.status(500).send('Internal error')
    }
  }
)

// ── getStorylineSyncData ─────────────────────────────────────────────────
// Polled by a WordPress cron job (see TEAC-Plugin-master/includes/
// class-teac-storyline-sync.php in the sibling Storyline-Replacement repo)
// to sync Part/theme/rule *metadata* (never content) down into WP-adjacent
// MySQL for dynamic Part-pooling selection — see /home/paul/.claude/plans/
// encapsulated-drifting-corbato.md §4. WordPress polls rather than
// Firestore pushing: no mysql driver or outbound-DB precedent exists in
// this codebase, and the droplet is self-hosted (not a managed Cloud SQL
// instance reachable via a proxy), so an outbound connection from here
// would mean exposing MySQL's port or building a tunnel that doesn't exist
// today, for no real gain over polling.
//
// Resolves each Part's `testTypes` (a list of TEAC role-type *labels*, e.g.
// "Approach ATC") into concrete `wpTestId`s here, server-side, so
// WordPress never needs to understand Firestore's testType-label matching
// — it just gets a flat list of (part, wpTestId) pairs to upsert. A Part
// with no testTypes (undefined/empty = eligible for every type, the
// established convention — see StorylinePart.testTypes) is expanded
// against every synced Test, not skipped. Only published Parts are
// included (drafts/archived excluded) — themes/rules have no publish
// lifecycle of their own, so all of them sync.
exports.getStorylineSyncData = onRequest(
  { secrets: [STORYLINE_SYNC_SECRET] },
  async (req, res) => {
    const secret = req.headers['x-sync-secret']
    if (!secret || secret !== STORYLINE_SYNC_SECRET.value()) {
      res.status(401).send('Unauthorized')
      return
    }

    const db = admin.firestore()
    try {
      const [partsSnap, themesSnap, rulesSnap, testsSnap] = await Promise.all([
        db.collection('storyline_parts').where('status', '==', 'published').get(),
        db.collection('storyline_themes').get(),
        db.collection('storyline_theme_rules').get(),
        db.collection('storyline_tests').get(),
      ])

      const testsWithWpId = testsSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(t => t.wpTestId != null)

      const parts = partsSnap.docs.map(d => {
        const p = d.data()
        return {
          firestoreId: d.id,
          partNumber: p.partNumber,
          // Active for selection purposes: not explicitly deactivated, not
          // a reserve/backup, and not retired-to-practice-only content —
          // matches the eligibility posture already used in
          // StorylinePartsPage/StorylineVersionEditorPage. Real candidates
          // must never be assigned backup or retired content by the future
          // dynamic Part-pooling selection this feeds.
          active: p.active !== false && !p.isBackup && !p.retired,
          themeFirestoreId: p.themeId ?? null,
          // Only ever consumed by the one-off legacy exposure backfill
          // (Phase D) — lets that script map an old content-pool code
          // (parsed from a historical booking's TestVersion) to a specific
          // synced wp_teac_storyline_parts row, without WordPress needing
          // any Firestore access of its own.
          legacyCode: p.legacyCode ?? null,
        }
      })

      const partTestTypePairs = []
      for (const d of partsSnap.docs) {
        const p = d.data()
        const eligibleTests = p.testTypes?.length
          ? testsWithWpId.filter(t => p.testTypes.includes(t.testType))
          : testsWithWpId
        for (const t of eligibleTests) {
          partTestTypePairs.push({ partFirestoreId: d.id, wpTestId: t.wpTestId })
        }
      }

      const themes = themesSnap.docs.map(d => ({ firestoreId: d.id, label: d.data().label }))
      const themeRules = rulesSnap.docs.map(d => ({
        firestoreId: d.id,
        part1ThemeFirestoreId: d.data().part1ThemeId,
        part4ThemeFirestoreId: d.data().part4ThemeId,
      }))

      res.status(200).json({ parts, partTestTypePairs, themes, themeRules })
    } catch (err) {
      console.error('getStorylineSyncData error:', err)
      res.status(500).send('Internal error')
    }
  }
)

// ── Test data for non-admins (security, 2026-12-07) ─────────────────────────
// test_bank holds reference levels (benchmark, calibrated*), difficulty and
// anchor flags, so only admins and trainers may read it directly. Raters get
// the fields a player needs, and only for tests on their own assignment.
const SAFE_TEST_FIELDS = ['testId', 'category', 'candidateName', 'candidateNationality', 'testType', 'recordingUrl', 'status']

function safeTest(d, fields = SAFE_TEST_FIELDS) {
  const data = d.data()
  const out = { id: d.id }
  for (const k of fields) if (data[k] !== undefined) out[k] = data[k]
  return out
}

// ── Short-lived recording links (2026-12-08) ────────────────────────────────
// test_bank.recordingUrl is a Firebase download URL whose token never
// expires, so anyone who was ever handed one could keep it. Raters now get a
// signed URL valid for RECORDING_LINK_HOURS instead. Signing needs the
// functions' service account to hold "Service Account Token Creator" on
// itself; until it does — or for recordings still in the old raterscores
// bucket, which this project can't sign — the stored URL is returned
// unchanged, so playback never breaks.
const RECORDING_LINK_HOURS = 12

// gs path of a download URL in our own default bucket, else null
function ownStoragePath(url) {
  const m = typeof url === 'string' && url.match(/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/([^/]+)\/o\/([^?]+)/)
  if (!m || m[1] !== admin.storage().bucket().name) return null
  return decodeURIComponent(m[2])
}

async function shortLivedUrl(url) {
  const path = ownStoragePath(url)
  if (!path) return url
  try {
    const [signed] = await admin.storage().bucket().file(path).getSignedUrl({
      action: 'read',
      expires: Date.now() + RECORDING_LINK_HOURS * 60 * 60 * 1000,
    })
    return signed
  } catch (err) {
    console.warn('shortLivedUrl: signing failed, returning stored URL —', err.message)
    return url
  }
}

async function callerRole(db, uid) {
  const snap = await db.collection('people').doc(uid).get()
  return snap.exists ? snap.data().role : null
}

exports.getAssignmentTests = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
  const db = admin.firestore()
  const { assignmentId } = request.data ?? {}
  if (!assignmentId) throw new HttpsError('invalid-argument', 'assignmentId is required')
  const aSnap = await db.collection('assignments').doc(assignmentId).get()
  if (!aSnap.exists) throw new HttpsError('not-found', 'Assignment not found')
  const a = aSnap.data()
  const isAdmin = (await callerRole(db, request.auth.uid)) === 'admin'
  if (a.raterId !== request.auth.uid && !isAdmin) {
    throw new HttpsError('permission-denied', 'Not your assignment')
  }
  // A published certification set is closed to its rater: exam recordings
  // aren't kept available to compare notes on (isReviewable() in
  // PreviousSetReview.tsx hides it in the app)
  if (!isAdmin && (a.category ?? 'rater_course') === 'rater_course' && a.status === 'published') {
    throw new HttpsError('permission-denied', 'This set has been published and can no longer be viewed')
  }
  const ids = a.testDocIds ?? []
  if (!ids.length) return { tests: [] }
  const snaps = await db.getAll(...ids.map(id => db.collection('test_bank').doc(id)))
  const tests = snaps.filter(s => s.exists).map(s => safeTest(s))
  await Promise.all(tests.map(async t => { if (t.recordingUrl) t.recordingUrl = await shortLivedUrl(t.recordingUrl) }))
  return { tests }
})

// Feedback Report (admin + senior_rater): every test, safe fields only.
exports.listTestsForFeedback = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Must be logged in')
  const db = admin.firestore()
  const role = await callerRole(db, request.auth.uid)
  if (role !== 'admin' && role !== 'senior_rater') throw new HttpsError('permission-denied', 'Not allowed')
  const snap = await db.collection('test_bank').get()
  // No recordings: the Feedback Report only needs to label and pick tests
  return { tests: snap.docs.map(d => safeTest(d, SAFE_TEST_FIELDS.filter(f => f !== 'recordingUrl'))) }
})

// ── Certificate validation (security, 2026-12-07) ───────────────────────────
// Replaces a public read of the whole certificates collection (names, numbers
// and PINs, checked in the browser). Public, no sign-in. PINs are 4 digits,
// so failed attempts are capped per certificate number.
const CERT_MAX_FAILS = 10
const CERT_WINDOW_MS = 60 * 60 * 1000

exports.validateCertificate = onCall({ invoker: 'public' }, async (request) => {
  const db = admin.firestore()
  const certNumber = String(request.data?.certNumber ?? '').trim().toUpperCase()
  const pin = String(request.data?.pin ?? '').trim()
  if (!certNumber || !pin || certNumber.length > 20 || pin.length > 10) {
    throw new HttpsError('invalid-argument', 'Certificate number and PIN are required')
  }

  const attemptsRef = db.collection('certificate_validation_attempts').doc(certNumber)
  const attempts = (await attemptsRef.get()).data()
  const now = Date.now()
  const recentFails = attempts && now - attempts.windowStart < CERT_WINDOW_MS ? attempts.fails : 0
  if (recentFails >= CERT_MAX_FAILS) {
    throw new HttpsError('resource-exhausted', 'Too many attempts for this certificate. Try again in an hour.')
  }

  const snap = await db.collection('certificates').where('certNumber', '==', certNumber).limit(1).get()
  const cert = snap.empty ? null : snap.docs[0].data()
  if (!cert || String(cert.pin) !== pin) {
    await attemptsRef.set(recentFails
      ? { fails: recentFails + 1, windowStart: attempts.windowStart }
      : { fails: 1, windowStart: now })
    return { valid: false }
  }
  return {
    valid: true,
    cert: {
      certNumber: cert.certNumber, pin: cert.pin, name: cert.name, date: cert.date,
      certType: cert.certType, certTypeName: cert.certTypeName,
    },
  }
})

// ── Reissue recording access tokens (admin, 2026-12-08) ─────────────────────
// Invalidates every permanent download link handed out before short-lived
// links: gives each test_bank recording in our bucket a new download token
// and rewrites its recordingUrl to match. Old links stop working at once.
// Admins and trainers read the new URL from test_bank as usual. dryRun
// reports what would change without changing anything.
exports.reissueRecordingTokens = onCall({ timeoutSeconds: 540 }, async (request) => {
  await assertAdmin(request)
  const dryRun = request.data?.dryRun !== false
  const db = admin.firestore()
  const bucket = admin.storage().bucket()
  const snap = await db.collection('test_bank').get()

  let reissued = 0, foreign = 0, missing = 0, noUrl = 0
  const failures = []
  // One token per file: several test_bank docs can share a recording
  // (e.g. merged duplicates), and each must end up with the same new URL.
  const byPath = new Map()
  for (const d of snap.docs) {
    const url = d.data().recordingUrl
    if (!url) { noUrl++; continue }
    const path = ownStoragePath(url)
    if (!path) { foreign++; continue }
    if (!byPath.has(path)) byPath.set(path, [])
    byPath.get(path).push(d)
  }
  for (const [path, docs] of byPath) {
    const file = bucket.file(path)
    try {
      const [exists] = await file.exists()
      if (!exists) { missing += docs.length; continue }
      if (!dryRun) {
        const token = crypto.randomUUID()
        await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } })
        const newUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`
        await Promise.all(docs.map(d => d.ref.update({ recordingUrl: newUrl })))
      }
      reissued += docs.length
    } catch (err) {
      failures.push({ testDocIds: docs.map(d => d.id), error: err.message })
    }
  }
  return { dryRun, reissued, foreign, missing, noUrl, failures: failures.slice(0, 20), failureCount: failures.length }
})

// ── Centre audits (2026-12-27) ──────────────────────────────────────────────
// Annual audit reminders, uploads and sign-off — see audits.js
Object.assign(exports, require('./audits')({ sendResendEmail, assertAdmin, RESEND_API_KEY }))
