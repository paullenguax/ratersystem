# RaterSystemNew — Rater Admin System

Aviation English rater management web app for Lenguax.

**Live:** `lenguax.com/ratersystem/`  
**Repo:** github.com/paullenguax/ratersystem

## What it does

Manages the full workflow of ICAO English rating: assigning tests to raters, entering scores, generating feedback reports, producing certificates (Lenguax + official CAA/DGAC forms), and syncing with Canvas LMS. Also hosts the admin interface for Benchmark Check and GPronTool.

## Tech stack

- React 19 + TypeScript + Vite
- Tailwind v4 + shadcn/ui (Base UI variant — use `render` prop, **not** `asChild`)
- Firebase Auth + Firestore + Storage (`ratersystem` project)
- React Router v6 with `basename="/ratersystem"`
- jsPDF + pdf-lib for PDF generation
- Deployed to SiteGround via GitHub Actions FTP on push to `main`

## Roles

| Page | admin | senior_rater | trainee | examiner |
|---|---|---|---|---|
| Dashboard | ✓ | ✓ | ✓ | ✓ |
| People | ✓ | | | |
| Test Bank | ✓ | | | |
| Test Versions | ✓ | | | |
| Events (Sessions) | ✓ | | | |
| Assignments | ✓ | | | |
| Scoring | ✓ | ✓ | ✓ | |
| Standardization | ✓* | ✓* | ✓* | ✓ |
| Scores | ✓ | | | |
| Standardization Results | ✓ | | | |
| Statistics | ✓ | | | |
| Reports | ✓ | | | |
| Feedback | ✓ | ✓ | | |
| Certificates | ✓ | | | |
| Official Forms | ✓ | | | |
| Centre Audits | ✓ | | | |
| Benchmark | ✓ | | | |
| Accent Course (`/accent-course`: shows the Accent Course editor running on this computer at `localhost:5180`, or the private preview at `lenguax.com/accent-preview/`; no data here) | ✓ | | | |
| Practice Sessions (trainers start them from Teach) | ✓ | | | |
| Admin (incl. Canvas Sync/Enroll/Audit, Enrollment Log, Auto-assign, Cert Assets, Pronunciation) | ✓ | | | |

\* admin always has access; senior_rater/trainee only if their `people` doc has `canStandardize: true` — see "Standardization" below.

Role is determined by the `people` Firestore collection — the doc ID **must** equal the Firebase Auth UID.

## Key Firestore collections

| Collection | Purpose |
|---|---|
| `people` | Raters + admins, keyed by Firebase Auth UID |
| `test_bank` | ICAO test recordings (51+ imported); `canonicalDifficulty`/`canonicalSE` from Rasch imports drive both Auto-assign and the self-serve picker; `category` (`'rater_course'` default, or `'standardization'`) separates the standardization test pool — every other test-pool consumer (Auto-assign, self-serve picker, Quick Entry, manual Score entry) excludes `'standardization'` tests |
| `sessions` | Named groups of scoring work; `canvasSectionId` links a session to a Canvas section for self-serve assignments |
| `assignments` | session + rater + tests; unit of work; `source: 'self_serve'` marks ones created by the self-serve flow; `category` (`'rater_course'` default, or `'standardization'`) determines which test pool and player the assignment uses; `confirmedAt` is the rater's explicit "yes, these are my answers" lock-in — distinct from `status: 'submitted'`, which just means all tests are scored |
| `scores` | Individual ICAO scores per rater per test (rater-course assignments only) |
| `standardization_scores` | Same shape as `scores` plus a `comments` field (≤250 chars), kept in a separate collection so standardization results never mix with rater-course scores — see "Standardization" below |
| `certificates` | Lenguax cert records (L-prefix numbers); `sharePointItemId`/`shareLink`/`shareLinkExpiresAt` hold the per-candidate anonymous SharePoint view link, when one has been issued. `raterId`/`sessionName` are set only on certificates issued from the Reports page (the rater and event it was issued for) |
| `certificateShareLinkLog` | Append-only audit trail of anonymous share links issued for certificates (candidate, cert number, link, expiry, issuer, timestamp) — admin read/write only |
| `audit_centres` / `centre_audits` | Register of test centres and one audit per centre per year (status, files, email log, sign-off). `centre_audits` is written only by functions. Settings in `config/audits` — see "Centre audits" below |
| `oversight_reports` | Annual Compliance Oversight Reports: findings and every version sent. Written only by functions |
| `official_forms` | CAA 5012 and DGAC 87i records |
| `cert_config/templates` | Storage URL overrides per cert type |
| `benchmark_items` | MCQ items for Benchmark Check — vocabulary/structure/comprehension constructs, reading/listening modalities |
| `benchmark_results` / `benchmark_flags` | Candidate results and item flags from Benchmark Check (separate `lenguax-benchmark-32392` project, not this one — admin reads require the `mintBenchmarkAdminToken` auth bridge) |
| `pronunciation_config/status` | Language status for GPronTool (`active` / `coming_soon` per language code). Public read (the charts site reads it signed out), admin write; written by Language Toggles on `/admin/pronunciation`. The Script Generator there takes audio filenames and schwa flags from the live `lenguax.com/pronunciation/phonemes.json`, never builds them itself. Each downloaded voice actor script starts with a RECORDING TIPS block for home recorders (delete it before sending to studio professionals) |
| `config/canvas` | Canvas API token, `courses` (curated `{id, name}[]` allow-list — drives Canvas Sync, self-serve gating, and the enroll wizard's course/section picker), `notificationEmail` for self-serve alerts |
| `canvasEnrollmentLog` | Unified log of Canvas enrollments from both WooCommerce (`CanvasCohortEnrollment` WP plugin) and the manual `/admin/canvas-enroll` wizard |
| `course_materials` | Trainer-only course notes/handouts: uploaded files (Storage `course-materials/`) or in-app markdown; shared per course type or per run |
| `courses` | Rater/refresher course runs: attendees (from Canvas sections or by hand) + the audio played; attending = heard it. Trainer-only. See "Training pool and Courses" |
| `actAsLog` | One entry each time an admin uses "View as" (admin, person, time). Written only by `actAsUser` — see "View as" below |
| `practice_sessions` / `practice_scores` | Ad-hoc live-course practice player (`/practice`), joined via a 6-character code; login is now optional (Canvas SSO) — see "Practice Sessions" below |
| `storyline_tests` / `storyline_versions` / `storyline_parts` / `storyline_template` / `storyline_events` | Test Versions (Storyline Replacement) authoring + the exported player's full telemetry stream — see "Storyline Replacement" section below |

## Local dev

```bash
npm install
npm run dev
```

Needs a `.env.local` file:

```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_BENCHMARK_API_KEY=...
VITE_BENCHMARK_AUTH_DOMAIN=...
VITE_BENCHMARK_PROJECT_ID=...
VITE_BENCHMARK_STORAGE_BUCKET=...
VITE_BENCHMARK_MESSAGING_SENDER_ID=...
VITE_BENCHMARK_APP_ID=...
```

The `VITE_BENCHMARK_*` vars are for reading/writing the Benchmark Check Firebase project from the admin UI.

## Deployment

GitHub Actions on push to `main` → FTP to `lenguax.com/public_html/ratersystem/`.

All env vars above must be set as GitHub Actions secrets. Also needs `FTP_HOST`, `FTP_USERNAME`, `FTP_PASSWORD`.

Build runs `tsc -b && vite build` — TypeScript strict mode is on, unused imports fail the build.

## Adding a person

**Invite (recommended, any role)** — People page → "Invite": takes name/email/role/`canStandardize`, calls the `invitePerson` Cloud Function, which creates the Firebase Auth user + matching `people` doc (UID = doc ID) together and emails the person a link to set their own password. Works for `admin`/`senior_rater`/`trainee`/`examiner`.

**Manual (fallback)** — the Firestore `people` doc ID must equal the Firebase Auth UID:
1. Firebase Console → Auth → Add user → copy UID
2. Firestore → `people` → new doc with that UID as the document ID; fields: `name`, `email`, `role`, `status` (`active`)
3. Firebase Console → Auth → send password reset to the user

Canvas SSO users: run Canvas Sync (Admin page) — it creates the `people` doc automatically, no password ever needed. A `people` doc is tied to its Canvas account by `canvasUserId` (stamped by Canvas Sync, the enroll wizard, self-serve auto-provisioning, and the first SSO sign-in of any older doc that matched by email); `canvasAuth` looks up by that ID first and falls back to email, and when the ID matches but the Canvas login email has changed it updates the doc's `email` to follow — so correcting a mistyped address in Canvas no longer locks the person out. When enrolling someone one at a time through the enroll wizard, ticking "This person will take a certification set" creates the same trainee `people` doc on the spot, so no separate Canvas Sync run is needed; leave it unticked for teachers and other Canvas-only enrolments.

Any already-active user can reset their own password anytime via "Forgot password?" on the login page (`sendPasswordResetEmail`, no Cloud Function involved).

## PDF generation

**Lenguax certs** — jsPDF, A4, mm units; template JPGs from `public/` or Firebase Storage override via `cert_config/templates`

**CAA 5012** — jsPDF image overlay on `CAA5012_ISSUE3_BLANK.png`, which is the CAA's **Issue 3 (Oct 2026)** form rendered at 300dpi from `public/UK CAA 5012-issue3 - Oct2026+.pdf`. Section 3 is now "Language Testing Body": Lenguax name, approval number GBR-LTB-0002, authorised signatory Ben Rimron (the Issue 2 "Head of Language School" field is gone). If the CAA reissues the form, re-render the PNG at 300dpi and re-measure coordinates with `pdftotext -bbox`. Always give a new background a new filename: static files are served `immutable` with a 1-year max-age, so browsers never re-fetch a same-named PNG.

**DGAC 87i-Formlic** — pdf-lib AcroForm field filling on `87iFormlic.pdf`; page 2 has hardcoded X ticks + signature/stamp overlays

Certificate validation is public at `/validate/:certNumber` (no auth required).

### SharePoint save + shareable links (`src/lib/oneDrive.ts`, `src/lib/msal.ts`)

Certificates upload to their own dedicated SharePoint site, `lxuk.sharepoint.com/sites/CourseCertificates` (site-level default sharing is "Anyone", separate from SUPERADMIN's policy). CAA 5012s and DGAC 87i's still upload to the SUPERADMIN site (`lxuk.sharepoint.com/sites/SUPERADMIN`) — these are unrelated official forms, not course certificates, and were deliberately left in place. Both go via Microsoft Graph using a per-staff-member delegated MSAL sign-in (`Files.ReadWrite.All`) from the "Connect"/"Disconnect" bar in the Certificates and Official Forms pages — there's no service account; uploads simply don't happen if nobody's connected, and a staff member needs SharePoint access to whichever site they're uploading to. `oneDrive.ts` resolves and caches a drive ID per site (`SharePointSite`, `'SUPERADMIN' | 'CourseCertificates'`) — every `uploadToSharePoint`/`createAnonymousViewLink` call must say which site it means, there's no default. `SP_FOLDERS_CERT`/`SP_FOLDER_CAA`/`SP_FOLDER_DGAC` map form types to destination folders relative to each site's document library root (e.g. cert type `'1'` → `Rater` on CourseCertificates; CAA/DGAC folders stay under their existing SUPERADMIN paths).

For certificates specifically (not CAA/DGAC), once the PDF is uploaded, `createAnonymousViewLink` calls Graph's `createLink` action to also mint a **per-candidate**, read-only, no-sign-in link (`type: 'view'`, `scope: 'anonymous'`) on the CourseCertificates site, defaulting to a 90-day expiry (Microsoft enforces a tenant-wide max on anonymous links, so don't assume a permanent one) — this is deliberately kept even though the site's own default link type is also "Anyone", so every cert reliably gets a working link regardless of the site-level default. The link and its actual (possibly tenant-clamped) expiry are stored on the `certificates` doc as `shareLink`/`shareLinkExpiresAt`, alongside `sharePointItemId` so the link can be regenerated later without re-uploading the file. Every link issued (create or regenerate) is also appended to `certificateShareLinkLog` for an audit trail. The Certificates page's records table shows expiry status and a regenerate action once a link exists (or a "Create" action if the record predates a link but has a stored `sharePointItemId`).

If `createLink` fails with a permissions/policy error, that means anonymous ("Anyone") links are disabled at the tenant or the target site level — it's a SharePoint admin setting (tenant sharing policy + site-level external sharing), not a code fix; the error surfaced in the UI says as much.

Certificates issued before this migration (2026-09) have `sharePointUrl`/`shareLink` values pointing at the old SUPERADMIN location — those links are expected to break and are not rewritten; only new certificates are affected.

## Canvas naming convention

`Rater Course` and `Refresher Course` are cloned annually on Canvas, with a section per cohort inside each year's clone:

- **Course**: `Rater Course {Year}` / `Refresher Course {Year}` (e.g. "Rater Course 2026") — clone yearly
- **Section**: `{Month} {Year}` for open monthly cohorts (e.g. "July 2026"), or the client/group name for closed cohorts (e.g. "Acme Airlines")
- **SIS IDs are not used anywhere in this integration** — everything (this app, the WP plugin, self-serve) reads/writes Canvas's own numeric `course.id`/`section.id`. No need to set one when creating a section.
- Set an **end date** on each section once its cohort finishes — `canvasSections()` auto-hides sections ended >7 days ago from every picker (enroll wizard, audits, self-serve), so this keeps them tidy without needing to touch `config/canvas.courses`
- `canvasSections()` (the enroll wizard's course/section picker) only shows courses listed in `config/canvas.courses` — a course (e.g. a master/template clone) not added there never appears in the wizard, even if the Canvas API token can see it. Add a course there (Canvas Sync page → settings) to make it selectable for manual enrollment.
- Add each year's cloned course to `config/canvas.courses` (via Canvas Sync's Settings panel) — this list is also the self-serve auto-provisioning failsafe's allowlist, so a course needs to be here before self-serve login works for its enrollees

## Cloud Functions (`functions/index.js`)

| Function | Purpose |
|---|---|
| `canvasAuth` | Canvas OAuth code → Firebase custom token. Requires a `people` doc matching the Canvas login email; creates the Firebase Auth user (UID = `people` doc ID) on first login. For self-serve logins (`selfServe: true`) with no matching `people` doc, auto-provisions one as a trainee — but only if the caller is actively enrolled in a course listed in `config/canvas.courses` and no existing person has a similar name (possible-duplicate case, left for an admin to link manually) |
| `canvasEnrollments` | All student enrollments for a course (used by Canvas Sync) |
| `canvasSections` | All sections across all accessible courses (admin, used by the enroll wizard and audits) |
| `canvasLookupUser` / `canvasUserSearch` | Exact-email / fuzzy-name Canvas user lookup (admin, enroll wizard) |
| `canvasEnroll` | Full manual enrollment: create-user-if-needed, optional email update, optional old-section conclusion, enroll, log (admin). With `certification: true` (the wizard's "will take a certification set" tick box) it also creates a trainee `people` doc keyed on the Canvas login email (`createdVia: 'canvas_enroll'`) unless one already exists for that email or a name-similar person exists — the latter is reported back as a possible duplicate to link in Canvas Sync rather than forked. Log entry stores the wizard's already-known `sectionName` (e.g. "Rater Course 2026 → July 2026") so `EnrollmentLogPage` shows something readable instead of a bare Canvas section ID |
| `canvasSectionEnrollments` | Students in one specific section (admin, section-membership audit) |
| `resendEnrollmentEmail` | Re-sends the "welcome to your course" email for one `canvasEnrollmentLog` entry (admin); for someone who has never logged in to Canvas (`last_login` null) it instead emails their personal "finish registration" link, read from their Canvas sent notifications (`/api/v1/comm_messages` — needs the account's `admins_can_view_notifications` setting and "Notifications - view" for the API token's user). Sends to the current Canvas login email rather than the logged one when they differ — backs the "Resend email" button on `/admin/enrollment-log`. Ports the WP plugin's `cce_send_enrollment_email` template so this works for manual-wizard entries too, which never touch WordPress and so have no equivalent action there. Looks up the course name from `sectionId` via the Canvas API; sends via Resend (`RESEND_API_KEY`) |
| `enrollmentWebhook` | HTTP endpoint the WordPress plugin POSTs to after each WooCommerce enrollment attempt; shared-secret auth (`x-webhook-secret` / `ENROLLMENT_WEBHOOK_SECRET`) |
| `requestSelfAssignment` | Self-serve exam entry point (any signed-in user). Resolves the caller's active Canvas section, finds-or-creates the matching `sessions` doc, and builds a 4-test `assignments` doc using unseen/difficulty-tier/well-known-anchor selection (same approach as Auto-assign) |
| `notifySelfServeSubmission` | Fires when a rater explicitly confirms their scores (`confirmedAt` newly set — not just all 4 tests being scored, which only flips `status` to `submitted`) on any non-standardization assignment, self-serve or admin-created (the name is historical); emails `config/canvas.notificationEmail` via Resend (`RESEND_API_KEY` secret), falling back to `DEFAULT_NOTIFICATION_EMAIL` (paul@lenguax.com) when that field is blank |
| `notifyStandardizationSubmission` | Same shape as `notifySelfServeSubmission`, for standardization assignments (`category === 'standardization'` instead of `source === 'self_serve'`, since examiners are always admin-assigned, never self-serve) — emails the admin the moment an examiner confirms their scores |
| `mintBenchmarkAdminToken` | Bridges an admin's identity into the separate `lenguax-benchmark-32392` Firebase project. Checks `people/{uid}.role === 'admin'`, then mints a custom token with an `admin: true` claim via a second `admin.app()` credentialed with the `BENCHMARK_SERVICE_ACCOUNT_KEY` secret — that claim is what the benchmark project's Firestore rules use to distinguish an admin from a training centre's scoped login (see Benchmark Check's README) |
| `createBenchmarkCentreAccount` / `deleteBenchmarkCentreAccount` | Backs the Benchmark page's Centres tab — creates/removes a centre's Firebase Auth user and matching `centre_accounts/{uid}` doc together in the benchmark project. Rejects a `centreId` already in use by a different account |
| `invitePerson` | Backs the People page's "Invite" action — creates a Firebase Auth user + matching `people/{uid}` doc (any role) in one step, then emails a password-reset link via Resend (`RESEND_API_KEY`) so the person can set their own password. Rejects a duplicate email. Email-send failure is logged but non-fatal — the account/doc are already valid at that point |
| `actAsUser` | Backs "View as" in the person drawer (admin). Refuses admins and people with no login, logs to `actAsLog`, and returns a custom token for the person with an `impersonatedBy` claim — see "View as (act as a user)" below |
| `reportStorylineEvent` | HTTP endpoint, no auth (called directly by the exported Storyline player, which has no Firebase SDK/session at all — see Storyline Replacement section). Accepts a telemetry batch (`{events:[…]}`) or the legacy `{type,…}` shape; writes every event to `storyline_events`, then emails per `STORYLINE_EMAIL_RULES` → `config/storyline.notificationEmail` (ops) / `.complianceEmail`, via Resend |

Every fire-and-forget notification email above (`invitePerson`, `notifySelfServeSubmission`, `notifyStandardizationSubmission`, `reportStorylineEvent`) goes through a shared `sendResendEmail()` helper that checks the response status and `console.error`s on failure — a bare `fetch().catch()` only catches network errors, not a bad HTTP status, so a revoked/invalid `RESEND_API_KEY` previously failed completely silently across all of them (discovered 2026-09-05 when `resendEnrollmentEmail`, which does throw, was the first to surface it). Check function logs if emails stop arriving — nothing will look broken in the UI otherwise.

See the full Canvas integration write-up (WP plugin ↔ Firebase ↔ RaterSystemNew) for the complete enrollment picture — ask Claude to regenerate it from `CanvasCohortEnrollment/canvas-cohort-enrollment.php` and this file if it's gone stale.

## Self-serve rater exam

A Canvas-enrolled trainee can go to `/take-test`, sign in with Canvas SSO, and land directly in the Scoring player (`/scoring`) pre-loaded with 4 tests — no admin setup required. Mechanics:

- The entry link (`TakeTestPage.tsx`) appends `state=self_serve` to the Canvas OAuth URL (`src/lib/canvasAuthUrl.ts`); Canvas round-trips that `state` back to `CanvasCallbackPage.tsx` unchanged.
- After Canvas sign-in, if `state === 'self_serve'`, the callback calls `requestSelfAssignment` and routes into `/scoring` with the new assignment ID, which `ScoringPage.tsx` auto-opens instead of showing the assignment picker.
- Test selection reuses `AutoAssignPage.tsx`'s tiering approach: tests this rater has never scored, spread across difficulty tiers (`Test.canonicalDifficulty`), with a preferred anchor that's both well-calibrated and has been scored by ≥100 distinct raters (`WELL_KNOWN_RATER_THRESHOLD` in `functions/index.js`). Picks are randomised among equally-eligible candidates (not just the single "best" one) and weighted toward whichever tests this specific section/cohort has used least so far (`cohortFreq` in `requestSelfAssignment`) — otherwise every brand-new trainee in a section would converge on the same handful of tests.
- **Which section the link uses** (`resolveActiveRaterSection` in `functions/index.js`): only the person's active *student* enrollments in courses on `config/canvas.courses` that are ticked "Certification exam" on Canvas Sync count (unticked = `noExam: true`, e.g. the Aviation English Teacher Course, listed only so the enrol wizard and Canvas Sync can use it). A course that isn't on that list, such as the Accent course, is ignored. A section where the rater has a set in progress wins — including a resit an admin issued after a finished set (`selfServeSectionState`; until 2026-12-21 such a section counted as finished, which sent a rater to another enrolled course and created a stray set there). Next comes the newest section with no set yet: section `start_at`, then course `start_at`, then course `created_at`; so someone still active in an old, finished Rater Course lands on their current refresher. If every section is finished, the newest one is used, so the rater sees "already submitted". Canvas page/module visibility plays no part, so the bare `/take-test` URL works even before the Canvas link is visible. A pending (unaccepted) or concluded enrollment never counts.
- The session a self-serve assignment files under is named `{Canvas course name} — {Canvas section name}` (e.g. "Rater Course 2026 — July 2026" or "Rater Course 2026 — Acme Airlines"), found-or-created by `canvasSectionId`. Course/section naming is otherwise just a Canvas-side habit — see "Canvas naming convention" below.
- Email alerts need the `RESEND_API_KEY` secret; the recipient is `config/canvas.notificationEmail` (set under Canvas Sync → settings → Notification email; blank = paul@lenguax.com); an in-app "self-serve submissions awaiting review" card also appears on the admin Dashboard regardless, and counts each confirmed self-serve assignment until it is Published on the Assignments page.
- **Failsafe:** if Canvas Sync hasn't been run yet for someone taking a self-serve exam, `canvasAuth` auto-creates their `people` doc (role `trainee`) rather than hard-failing — gated on active enrollment in a course from `config/canvas.courses` and no name-similar existing person. Auto-created accounts show a small "auto" badge on the People page for a quick admin sanity check.

## Scoring player (`ScoringPage.tsx`, `/scoring`)

Shared by all three roles for working through an assignment's 4 tests — used both by the self-serve flow above and by normal admin/senior_rater/trainee scoring.

- **Trainee-only anonymisation**: when `role === 'trainee'` (`isTraineeExam`), tests are labelled "Candidate A/B/C/D" instead of showing the candidate's real name, test type, nationality, or test ID — so a rater sitting their own certification exam can't cross-reference which recordings they were assigned. Admins/senior raters scoring elsewhere always see full detail; this is scoped by role, not by page or session type.
- **Drafts survive navigation**: in-progress slider values are mirrored into an in-memory `drafts` map (keyed by testDocId) as you type, independent of what's saved in Firestore. Switching to another candidate and back restores an unsaved edit rather than silently reverting to the last-saved value.
- **Auto-save on navigate-away**: every way of leaving a test with a complete, unsaved change (arrows, "Back to summary," "← Assignments") saves it first automatically — you can't lose an edit just by clicking away without an explicit submit.
- **Review → confirm → lock**: once all 4 are scored, a summary screen ("Review your scores") shows each candidate's overall level (click to expand the full 6-dimension breakdown). Nothing is final until the rater clicks "Yes, that's my scores," which sets `assignment.confirmedAt` — distinct from `status: 'submitted'` (which just means all 4 are scored, and still allows "Review or change an answer"). Once confirmed, there's no UI path back into edit mode.
- **One unified "Continue" button**: never a dead end. It saves the current test if needed, then goes to whichever makes sense next — the nearest not-yet-scored candidate (`findNextIncompleteIdx`, searches forward and wraps, so it works regardless of what order you actually score things in), "Complete" if this is the last one left, or "Back to summary" while reviewing. Flanked by prev/next arrows in the same bottom bar for quick manual navigation.
- **Save confirmation that outlives the navigation**: a `justSaved` toast ("✓ Candidate A saved") persists ~2.5s across whatever screen you land on next, since a save and the navigation that follows it don't always happen on the same screen. A separate, non-expiring `editedThisSession` badge marks any test you've actually changed (not just scored) for the rest of the session, so returning to a candidate later still shows whether you're looking at your edit or the untouched original.
- **Accessibility**: the amber "you changed this" state is backed by a pencil icon and screen-reader-only text, not colour alone; an `aria-live` region announces candidate changes (switching tests updates content in place rather than navigating to a new page); icon-only nav buttons have `aria-label`s. The main button shows a shorter label on narrow screens (`sm:` breakpoint) since the full destination-aware label ("Continue to Candidate C") can overflow next to the flanking arrows.

`PracticeScorePage.tsx` (`/practice/:code` — the separate live-practice player for in-course group exercises, joined via a 6-character code, no login) reuses only the ready-to-submit banner/bar-colour treatment from this page, not the rest of it — it's always a single test with no multi-candidate navigation, review, or confirm step.

## Standardization (`StandardizationPlayerPage.tsx`, `/standardization` + `/standardization-results`)

A second, entirely separate test/assignment/score pipeline for standardization exercises, kept deliberately isolated from the rater-course one so the two pools can never cross-contaminate:

- **UI labels**: the Test Bank/Assignments category pickers and filters display "Certification"/"Standardization"/"Training" (`CATEGORY_LABELS` in `src/lib/testPool.ts`). History: 2026-07-30 `standardization` was relabelled "In-session" because Practice Sessions also drew from it; 2026-10-18 relabelled back to "Standardization" once Practice moved to the Training pool (the audio actually played in session is now Training, so "In-session" had become misleading). Display-only both times. The underlying `category` values (`'rater_course'`/`'standardization'`), this section's own name, its route (`/standardization`), Firestore collections, and Cloud Function names are all unchanged — don't conflate the UI label with the internal identifier when grepping for one or the other.
- **Test pool**: `test_bank` docs get `category: 'rater_course' | 'standardization' | 'training'` (undefined = `'rater_course'`). Shown as a coloured pill (`CategoryBadge.tsx`) in Test Bank and Assignments. Every exam consumer (Auto-assign, the self-serve picker, Quick Entry, manual Score entry, Statistics/Anchors test-number lookups) uses `isExamPoolTest()` (`src/lib/testPool.ts`; mirrored in `functions/index.js`) — a **positive** match on `rater_course`. It used to be `!== 'standardization'`, which would have silently let the Training pool into exams; never go back to an exclusion check. See "Training pool" below.
- **Assignments**: `assignments` docs get the same `category` field, chosen as the *first* field when creating one (locked once created — can't be changed after tests are picked). Choosing "Standardization" filters the test checklist to that pool and the rater picker to people with `role === 'examiner'` or `canStandardize: true`; choosing "Certification" excludes examiners from the rater picker. A **new** Standardization assignment takes a multi-select rater checklist (search + Select all) instead of the single picker and writes one `assignments` doc per ticked rater in a `writeBatch`, skipping raters who already have any assignment in that session. Sessions are **not** category-scoped — `Session.type` already means something else (`calibration`/`reliability` etc. are rater-course work), so any session can host either category. A dedicated `examiner_standardization` `Session.type` exists purely as an organizational label for events built around this work — it doesn't restrict which category of assignment a session can hold, same as every other type.
- **Test numbering**: standardization tests get their own auto-assigned number, separate from the legacy rater-course `testId` sequence, and shown prefixed "S" (e.g. "S3") everywhere a test number appears — via the shared `formatTestNumber()` helper in `src/lib/testNumber.ts`. Rater-course tests keep the plain "#3" format; neither sequence is auto-assigned except this one (new rater-course tests still get no number, matching the pre-existing behavior — `testId` was only ever populated for the ~51 legacy imported tests until now). Auto-assignment fires whenever the Test Bank edit form's "Test number" field is left blank and the category is standardization — **not just on create**: switching an existing test's category into standardization also triggers it (fixed 2026-07-30; previously only new tests got a number, so converting an existing rater-course test carried its old numeric id straight into the standardization namespace and usually collided with one already in use there). A typed value always wins over auto-assignment regardless, and is the way to backfill a number onto a test created before auto-numbering existed. Saving blocks if the typed number is already used by another test in the same category (the two "#"/"S" sequences are checked independently).
- **Gotcha (fixed 2026-07-30)**: Firestore stores an unset `testId`/`durationSeconds` as `null` (Firestore rejects real `undefined`), but the edit form's Zod schema only accepts `undefined` for an empty optional field. `TestDrawer.tsx`'s `reset()` used to load that `null` straight into form state, so saving *any* test with a blank number or duration failed validation with a raw "Invalid input" message before `onSubmit` ever ran. Now normalized to `undefined` on load — if a similar "Invalid input" surfaces on another optional numeric field loaded from Firestore, check for this same pattern first.
- **Gotcha (fixed 2026-07-30)**: Base UI's `<Select.Value>` renders the raw stored value when it has no explicit label mapping, not the matching `SelectItem`'s text — the Category picker showed literal `standardization` in the trigger instead of its label until an explicit `children={(v) => label}`-style mapping was added (same workaround already used in `AssignmentDrawer.tsx`; see also `feedback_baseui_select_value` gotcha pattern). This was invisible before the label rename above since the old label text nearly matched the raw value — worth checking any other Select trigger in this codebase that lacks an explicit label mapping if a similar "shows the wrong text" report comes in.
- **Test Bank form**: the Duration (seconds) field was removed (2026-07-30) — it was optional, unenforced, and not read anywhere else in the app (not displayed in Test Bank, not used by scoring/players). `Test.durationSeconds` stays in the schema/type since old data and `ImportTestsPage.tsx` still populate it; there's just no way to set it by hand anymore.
- **Standardization Results** also has a plain CSV export (`Export CSV`, matches the export already on the Scores/Practice Sessions pages) and emails the admin via `notifyStandardizationSubmission` the moment an examiner confirms an assignment — see the Cloud Functions table below.
- **Player** (`StandardizationPlayerPage.tsx`, `/standardization`): an independent copy of `ScoringPage.tsx`'s mechanics (drafts, auto-save-on-navigate-away, single "Continue" button, review → confirm → lock via `assignment.confirmedAt`) — not shared code, same precedent as `PracticeScorePage.tsx`. Differences from `ScoringPage.tsx`: no trainee Candidate-A/B/C/D anonymisation (never a blind exam here), no self-serve flow, and an added free-text comments field per test (`maxLength 250`, tracked in the same draft map alongside the 6 ICAO scores). **Auto-open** (2026-12-16): skips the assignment picker when there's nothing to pick — opens the assignment passed as `location.state.assignmentId` (the Dashboard's standardization cards send it), or the only pending assignment if there's exactly one; once per visit, so the back button still shows the list.
- **Results** (`StandardizationResultsPage.tsx`, `/standardization-results`, admin-only): writes go to `standardization_scores`, a separate collection from `scores` (same shape minus `published`, plus `comments`) — modeled on `ScoresPage.tsx`'s fetch-all + client-side substring filter pattern (filter by rater/candidate/event name), without the Rasch-export/permanent-rater-number logic, which is a rater-course-specific psychometric concern. Scores are saved per test before the rater confirms and stay editable until `confirmedAt` is set, so the page also reads all `category == 'standardization'` assignments to show a per-row **Status** (Confirmed / Not confirmed, also a `Confirmed` CSV column) and a progress panel above the table (confirmed / scored-not-confirmed / in progress / not started counts, with expandable name lists for chasing).
- **Feedback** (2026-12-16): the Assignments review page's "Feedback for rater" panel now also covers standardization assignments, and Standardization Results has **Release feedback to all confirmed** (confirmed, not-yet-released assignments only, suggested flags). Reference logic is shared in `src/features/assignments/feedbackReference.ts`: for standardization it's `test.standardizationReference` (admin-set on Standardization Results → Reference scores, `ReferenceScoresPanel.tsx`; overall = min of six; stored on `test_bank`, never in `safeTest`) if present, else the mean of other peers' scores (examiner/admin/`canStandardize`, ≥3, own assignment excluded) — no Rasch fallback. `AssignmentReview.basis` records `'reference' | 'group'` per test so the rater's view (`PreviousSetReview.tsx`, now category-aware, shown on the Standardization page under the pending list) can say what they were compared with. No automatic notification on release.
- **Access**: gated by `ProtectedRoute`'s `requireStandardization` prop — `role === 'admin' || role === 'examiner' || canStandardize`. `AuthContext` carries `canStandardize` alongside `role` from the same `people/{uid}` read. `AppShell`'s nav uses the same OR-condition for the "Standardization" sidebar item.
- **Onboarding**: examiners (and any existing rater given `canStandardize: true`) are created via the "Invite" flow — see "Adding a person" above.
- **Results audio**: `StandardizationResultsPage.tsx` also has an inline play/stop button per row (same toggle pattern as Test Bank), so a score can be reviewed against its recording without leaving the page.
- **Fed by Practice Sessions too**: see below — a trainer can promote Canvas-identified Practice Session scores straight into `standardization_scores`.

## Practice Sessions (`/practice`, public `/practice/:code`)

Ad-hoc live-course exercise: a trainer creates a session (optionally linked to a `test_bank` recording), shares the 6-character-code link, and participants score along in real time — no account required by default.

- **The trainer plays the recording, not participants**: the audio player (with speed controls) lives in the trainer's session view (`PracticePage.tsx`'s `ResultsView`) — they play it once for the whole group (e.g. over speakers in the room). The participant-facing scoring page (`PracticeScorePage.tsx`) has no player at all, just a static "Your trainer is playing the recording" message; it never had one for ad-hoc (no linked test) sessions, and now doesn't for linked-test sessions either.
- **Identity is optional**: on landing at `/practice/:code`, an unauthenticated participant sees a prominent "Continue with Canvas" link before the old free-text name field. It reuses the self-serve exam's Canvas OAuth plumbing as-is (`canvasOAuthUrl`/`canvasAuth`/`CanvasCallbackPage.tsx`) via a second recognized `state` shape, `practice:<code>` — Canvas always redirects to the one fixed callback URL, so this opaque `state` string is what tells the callback "come back to this practice session" instead of the exam flow. A "I don't have a Canvas account" toggle still exposes the original anonymous name-entry, with a note that those scores can't be promoted.
- **Identified scores** carry `raterId`/`raterName` on the `PracticeScore` doc (anonymous ones omit both) and are looked up fresh from Firestore on reload (works across devices) instead of the `localStorage` check the anonymous path still uses.
- **Promote to standardization pool**: in the trainer's results view (`PracticePage.tsx`), a "Save to standardization pool" button sits next to the existing "Clear scores" delete — two independent choices, not a combined action. It copies every Canvas-identified, not-yet-promoted score into `standardization_scores` (stamping `promotedToStandardization: true` on the source so re-clicking is idempotent), using the session's linked `test_bank` doc for `candidateName`/`testType`/`testNumber`. Only available when the session was built from a real Test Bank recording — an ad-hoc session with no linked test has nothing to attach a standardization record to. Written as the signed-in admin, so the existing `standardization_scores` create rule's `isAdmin()` branch already covers it — **no Firestore rules changes were needed for any of this.**
- **Finding the right test to link**: the "New session" dialog's test picker only ever offers `category: 'training'` tests (since 2026-10-16; before that it used the standardization pool). Certification tests must stay unseen until the final exam, and Standardization tests may eventually join the exam pool, so neither is ever previewed live. Filterable by `Test.raterCourseDay`, sorted by day then test number.

## Training pool and Courses (2026-10-16, Phases 1–4 built, not yet deployed)

Goal: RaterSystem as the hub for Initial Rater Courses and Refresher Courses — which audio each course plays, who attended (from Canvas), and therefore who has heard which recordings, so a trainer can pick audio new to a cohort. Canvas course content is identical every run; only the audio played live (Zoom/Teams) differs.

- **Training pool (Phase 1, built)**: third `test_bank` category, `'training'`, UI label "Training", numbered in its own `T1, T2…` sequence (`formatTestNumber`). Course audio lives here and **must never reach an exam** — guaranteed by `isExamPoolTest()` (see Standardization → Test pool).
- **Course sets** (revised 2026-10-17 after seeing the real records): `Test.raterCourseDay` (1–5) marks the Initial Rater Course's fixed set; `Test.refresherNumber` marks refresher set **RC N**. Each RC number is a *fixed set run for many cohorts* (RC1 was run 19 times, 2022–2025), not a one-off course — a new number means a new set for repeaters. Editable in the test drawer (Training only) and in bulk from Test Bank's selection bar (**Tag: RC set… / Rater Course day…**); Test Bank's Course column shows both, and the set filter covers each day, each RC in use, and "Not in any course set" (useful when assembling the next RC). **Several RC sets per recording (2026-11-15)**: `Test.refresherSets: {n, day}[]` is canonical when present; `refresherNumber`/`refresherDay` mirror its first entry so older records (which only have the pair) and simple checks keep working — no migration. Read via `rcSlots()`, test membership via `rcDayIn(t, n)` (undefined = not in that set), write via `rcFields(slots)` / `rcDayFields(t, n, day)` in `src/lib/courses.ts`; never write `refresherNumber` directly. The drawer has a per-set list (+ Add RC set, each with its own day); bulk bar is **Add to RC set… / Remove from RC set… / RC day…** (RC day uses the Course set filter's RC when a recording is in several). **Courses → From Canvas (2026-11-15)**: `CanvasCoursesPanel.tsx` calls `canvasSections` (now also returns `sectionStartAt`), drops sections already in any `course.canvasSections` and those whose computed end is past, guesses kind from the Canvas course name (/refresher/ vs /rater/), start from `section.start_at` else a "{Month} {Year}" in the section name (flagged), end = start + `COURSE_DAYS − 1`; creating writes a course like `CourseDrawer` does plus `canvasSections` and attendees from `canvasSectionEnrollments` (via `mergeAttendees`). **Find duplicates** (`DuplicatesPanel.tsx`, `src/lib/mergeTests.ts`) groups active Training tests by identical URL or Storage `md5Hash` (exact) or same `normName(candidateName)` + testType + duration within 3s (likely, unticked until checked); merging into a keeper unions course sets/days (keeper's day wins, conflicts reported), appends the others' teaching/admin notes under a "Notes merged from T12" heading, repoints `courses.testDocIds` + `playedAt`, `practice_sessions`/`scores`/`standardization_scores.testDocId`, rewrites `T12` → keeper's number in markdown `course_materials`, and retires each duplicate with `mergedInto: keeperId` (audio left in Storage).
- **Legacy `courseTag`/`dayLabel`**: superseded, no longer editable, left in the data. Shown faintly in Test Bank's Course column and the drawer as a hint while sorting.
- **Bulk move**: Test Bank row checkboxes → "Move to Training / Standardization". Renumbers moved tests in the target pool's sequence; moving to Training converts a legacy "Rater course · Day N" tag into `raterCourseDay`. No bulk move to Certification on purpose — making a test exam-eligible is a one-at-a-time edit. Changing Category on a single test in its drawer behaves the same way (2026-10-18): the number box clears and the test takes the next number in its new pool on save — including Certification (next free #) — instead of carrying its old number across (S3 → T3); switching back restores the original, and a typed number always wins.
- **Trainer flag (Phase 2, built)**: `people.isTrainer` (People drawer checkbox); admins always count. `AuthContext.isTrainer`, `ProtectedRoute requireTrainer`, nav `trainerOnly`. Firestore `isTrainer()` rule helper gates `courses` and lets trainers read all `people` (attendee matching, trainer picker). `canvasSections`/`canvasSectionEnrollments` accept trainers via `assertTrainer()` (read-only Canvas calls; the rest stay admin-only).
- **`courses` collection (Phase 2, built)** — one doc per *run* (one cohort, one date): `kind: 'rater' | 'refresher'`, `number` (refreshers: which RC set — defaults to the newest set in use), `name` (blank = auto, e.g. "Refresher Course 1 — February 2025", `autoCourseName()`), `startDate`/`endDate` (YYYY-MM-DD strings), `trainerIds[]`, `canvasSections[{id,name}]`, `attendees[{personId?, canvasUserId?, name, email?}]`, `testDocIds[]`, `notes`. **Attending a run = heard all its `testDocIds`.** A run copies its set (`setForCourse()`) at creation so later edits to the set don't rewrite what an earlier cohort heard; the trainer can then add/remove recordings for that run only (shown as "added for this run" / "N left out"), and "Update from <set>" re-copies. **Re-sync from sets** (2026-10-22, `ResyncPanel.tsx`, Courses page header — replaced the one-shot "Apply course sets", which only filled runs with *no* audio and so couldn't be re-run as a set was built up): pick one set (Initial / RC n) and optionally "only courses starting on or after" a date; preview shows how many runs will be updated, already match, or are **skipped because a trainer changed their audio by hand** (`Course.audioTweakedAt`, set by Add audio/remove on the course page, cleared by "Update from set" or a re-sync). Re-sync deliberately overrides the copy-at-creation rule — fine while a set is being assembled; once settled, use the date so changes reach only current/future cohorts and past runs keep what they actually heard. The "N courses have no audio yet" banner opens this panel.
- **Pages**: `/courses` (`CoursesPage.tsx`) list + create — set tabs across the top (All · Initial · RC1…, with counts; `?set=initial|rc3` in the URL), a search box matching course names **and attendee names** (matching names shown under each course — "which refreshers has Rahul done?"), and three sections (2026-10-21): **Coming up** (running or future, soonest first; upcoming/running pills), **Recent** (the `RECENT_COUNT` = 3 most recently finished, newest first), and **Earlier** (the rest, undated runs included) folded below; runs with no audio show an amber "none"; `/courses/:courseId` (`CourseDetailPage.tsx`) — attendees (link a Canvas section → pull its students, merged/matched to `people` by Canvas ID then email, same precedence as Canvas Sync; re-pull a linked section any time; add by hand from a people datalist or free text — attendees don't need a `people` record), audio (rater runs grouped by day; refreshers get an **Add audio** picker over the Training pool with "New to everyone on this course" (default on, uses `cohortExposure()`) and "Hide Rater Course set" (default on — every refresher attendee did the initial course) filters, plus a "heard by N" chip with names on hover).
- **Exposure display**: `CourseExposure.tsx` — "Heard on courses" in the Test Bank drawer (Training tests) and "Courses attended" in the People drawer. Computed client-side from all `courses` docs (`src/lib/courses.ts`), nothing denormalised onto tests/people.
- **Course materials (Phase 3, built)** — `course_materials` collection: `scope: 'rater' | 'refresher' | 'course'` (+ `courseId` for one run), optional `day` (rater only), `title`, `kind: 'file' | 'markdown'`; files carry `fileName`/`storagePath`/`url`/`contentType`/`size`, notes carry `markdown`; `updatedByName`/`updatedAt`. Files live in Storage at `course-materials/{materialId}/{fileName}` (doc created first so the path uses its ID; doc deleted if the upload fails). A course page's Materials section shows that run's items plus the shared ones for its kind (`materialsForCourse()`); `/courses/materials` (`SharedMaterialsPage.tsx`) manages the shared ones. Notes open in `/courses/materials/:materialId` (`MaterialEditorPage.tsx`): markdown textarea + live `react-markdown` preview (reuses `.manual-prose`), Ctrl+S, unsaved-changes guard (Back-link confirm + `beforeunload` — `useBlocker` isn't available because the app uses `<BrowserRouter>`, not a data router), "Print / PDF" (prints the rendered preview in a clean window), ".md" download.
- **Teach view (2026-10-17)** — `/courses/:courseId/teach` (`TeachPage.tsx`; "Teach" buttons on the course page and each Courses row). Rater runs get Day 1–5 tabs (by `Test.raterCourseDay`, plus "Added for this run" for untagged tweaks; `?day=` in the URL); refreshers Day 1–3 since 2026-11-07 (see Refresher days below). Audio checklist with a single sticky player (0.75–1.5× speed) for playing to the room; a recording **ticks itself off when it plays to the end**, ticks are also manual, stored as `courses.playedAt.{testDocId}` (serverTimestamp / `deleteField()`), shared by everyone viewing the run. **Progress only** — "heard" is still attendance-based. Side panel lists the students; below the audio, that day's materials (`CourseMaterial.day`) then whole-course ones — files open in a new tab, notes expand in place already rendered, with Edit and Print.
- **Practice in Teach + class screen (2026-12-11)** — from trainer feedback about juggling windows mid-session. **Practice** on a Training recording's row starts a `practice_sessions` doc with `courseId` (title uses the T number, never the candidate name; helpers in `src/lib/practice.ts`, shared with `PracticePage`). `PracticePanel.tsx`'s `useCoursePractice()` finds the course's live session by `courseId` + `status: 'active'`, so it survives a reload; playback uses Teach's single player. One live session per course from this page. Practising another recording asks **Keep the same link** (`nextRecordingOnSameLink()`: bumps `PracticeSession.round`, appends to `rounds[]`, rewrites title/testDocId/testLabel; each `PracticeScore.round` says which recording it scores, absent = 1; `PracticeScorePage` follows the session doc live and resets to scoring when the round changes, reusing the anonymous name from localStorage) or **New link** (closes it, new code). Teach and the admin results show one round at a time; promotion uses that round's test. **Class screen** — `/courses/:courseId/screen` (`ClassScreenPage.tsx`, outside `AppShell`, `requireTrainer`): a pop-up for the projector or Zoom/Teams share that displays only what Teach sends over a `BroadcastChannel` (`src/lib/classScreen.ts`: blank / join link + QR / results / document). Results are sent as levels only, so names never reach that window — keep it that way. It echoes its selection back, so reloading Teach picks up what's showing. **Bar of shown documents (2026-12-12)**: everything shown joins Teach's sticky bar (Blank / Join link / Results / one button per document; `sessionStorage` per course) for one-click switching; the class screen keeps up to 8 documents mounted (hidden, never reordered: moving an iframe reloads it), so switching back is instant and keeps the PDF page. Same browser only. **Documents**: PDFs, images and notes render in-page (`DocViewer.tsx`; PDFs fetched as a blob); Office files still open separately. Opening a PDF or image in a new tab goes to `/courses/materials/:materialId/view` (`DocTabPage.tsx`), which titles the tab with the document's name; don't link to the Storage URL directly, as browsers label that tab with the storage path. **Teaching notes on the class screen**: a recording's `teachingNotes` are shown as a markdown document with the ID `notes:<testId>` (`notesDoc()`), titled by number, never the candidate's name. **Pointer and highlighter** (class screen only, tools in its bottom right corner): `Markable.tsx` draws marks as fractions of the content, held in `ClassScreenPage` state and never saved; keyed by content, so they drop when a note is edited or a score arrives. To allow this, `ClassScreenDoc.tsx` draws PDFs with **pdf.js** (`src/lib/pdfPages.ts`, loaded on demand, legacy build for older browsers) instead of the browser's viewer, which is kept as the fallback if a PDF won't open. The `pdfjsFiles` plugin in `vite.config.ts` copies its decoders and fonts to `dist/pdfjs-<version>/`. Teach's side panel and document tabs still use the browser's viewer. **Download all** (`src/lib/downloadDay.ts`) zips a tab's Training audio + documents. Rules: `isTrainer()` can now create/update `practice_sessions` and read/delete `practice_scores`; deleting sessions and promoting to standardization stay admin-only.
- **Session plans (2026-10-21)** — a markdown note with `CourseMaterial.isSessionPlan` (toggle: "Make plan" on the materials row, or the Session plan checkbox in the note editor — both save immediately). In Teach, plans placed on the current tab (same placement rules as other materials: a rater day, any day, refreshers, General documents' Show in…) render **open at the top**, above the audio, instead of in the materials lists. `SessionPlanView` (`TeachingNotes.tsx`) turns `T12`-style references (word-bounded; not `ATC12`/`#T12`) into ▶ buttons for any Training recording in the run — ✓ once played, highlighted while playing; a number not in the run stays text with a dotted underline/tooltip. The tab's audio checklist is ordered by first mention across its plans (`recordingRefsInOrder()`), unmentioned recordings after in their usual order.
- **Teaching notes per recording** — `Test.teachingNotes` (markdown) + `teachingNotesUpdatedBy`/`teachingNotesUpdatedAt`: what to point out to the class, written once per recording and shown on every course that plays it. Edited by admins in the Test drawer (Training tests) or by any trainer inline in the Teach view (notes button per row: expands under the row, Edit/Add notes). `firestore.rules` lets `isTrainer()` update **only** those three `test_bank` fields (`affectedKeys().hasOnly`). `TeachingNotes.tsx` renders them; m:ss timestamps (`0:42`, `12:05`; not h:mm:ss or ratios) become ▶ buttons that load the recording if needed and seek to that point. The older `Test.notes` field is now labelled admin-only and isn't shown to trainers.
- **General documents** — `CourseMaterial.scope: 'library'`: documents not tied to any course (rater documents etc.), managed on `/courses/materials` (now titled "Materials & documents"). Each general document has **Show in…** (2026-10-20): `CourseMaterial.showIn: {kind: 'rater'|'refresher', day?}[]` — rater courses on any day or chosen days 1–5 (mutually exclusive), and/or all refreshers. It stays one document; `materialsForCourse()` includes it on matching runs and `materialDays()` places it on the right Teach tab. Teal badges on the row show where it appears ("Rater · Day 2", "Refreshers", or "Not on any course"). The Teach view also has a folded **General documents** section at the bottom listing every general document not already shown above. Any materials section has **Import .md** (one editable note per .md/.txt file). PDF export everywhere goes through `src/lib/printDocument.ts`: opens the rendered HTML in a Lenguax-branded print window (logo header, date, brand-blue headings, A4, "Page N of M" via `@page` margin boxes — Chrome/Edge) and the print dialog's *Save as PDF* produces the file.
- **Refresher days (2026-11-07)**: refreshers now have Day 1–3 like the rater course's Day 1–5 (`COURSE_DAYS`, `courseDayNumbers()` in `lib/courses.ts`). `Test.refresherDay` (1–3) is the day within the recording's RC set — set-level, so every run of that set uses it; `recordingDay(test, course)` resolves a recording's day for a run (rater → `raterCourseDay`; refresher → `refresherDay` only if the recording is in that run's RC set, else null). Editable inline in Test Bank's Course column (which now sorts rater days, then RC set + day), in bulk (**Tag: RC day…**), in the test drawer, and (admins) per recording on a refresher course page's Audio list. Teach gives refreshers Day 1–3 tabs plus a **No day** tab for untagged/hand-added recordings; materials and session plans take a `day` on refreshers too (`MaterialsSection` `dayCount` prop replaces `allowDay`), and General documents' refresher placements combine RC sets × days (`{kind:'refresher', number?, day?}`). Clearing a test's RC set in bulk also clears its `refresherDay`.
- **Materials for one RC set (2026-11-07)**: refresher-scope materials carry `CourseMaterial.refresherNumber` (blank = every refresher; existing items have no field and stay all-refreshers, no migration). `materialsForCourse()` shows a refresher run its own RC set's items plus all-refresher ones; General documents' `showIn` refresher placements take an optional `number` the same way (Show in… → All refreshers *or* chosen RC chips, mutually exclusive like Any day / days). Picked before adding ("All refreshers / RC n only" in the Refresher courses section, options from `refresherNumberOptions()` = sets in use + the next one), on each row's RC drop-down, or in the note editor; a refresher course page also offers "All RC n courses" as an Add-to target.
- **Correcting a material's day (2026-10-22)**: rater-course materials (scope `rater`, or `course` on a rater run) show a Day selector (Any day / Day 1–5) on their row in any materials list and next to the location line in the note editor; changing it saves immediately. General documents use Show in… instead.
- **Storage access for trainers**: Storage rules can't read Firestore in this project, so `syncAdminClaim` now also sets a `trainer: true` claim (admins + `isTrainer`); `course-materials/` allows `isAdmin() || token.trainer`. A newly-ticked trainer must sign out/in once before uploads work. File URLs are Firebase download-token URLs — anyone holding a link can open that file, the same as test-bank audio.
- **Import past courses (Phase 4, built; reworked 2026-10-17 for the real sheet `docs/Rater Courses.csv`)** — `/courses/import` (`ImportCoursesPage.tsx`, logic in `src/lib/courseImport.ts`). Paste from a spreadsheet (tab-separated) or upload a CSV; one row per attendee per course; columns auto-guessed from headers (`Which Course, Issue Date, Forename, Surname` maps with no changes) and re-mappable. Handles: separate first/last name columns (older rows have the whole name in Forename); titles (`Capt.`) dropped; ALL-CAPS names title-cased; course cells like `RC1 (2022)` (year ignored), `Initial`, and combined `RC1 (2022) & RC2 (2023)` (row goes into both runs); dates `12th March 2025`, `19-Jun-26`, `12/03/2025`, ISO, Excel serials; year typos (`20222` → 2022, flagged); missing years (`8th July`) inferred from the surrounding dated rows (sheet assumed roughly chronological, flagged); a blank course type takes the only course run on that date (flagged); a blank date goes into an undated run (flagged). **Runs are grouped by set + date** and merge into an existing course with the same kind/RC number/start date. People are linked by email, else exact name (word order and accents ignored); near matches offered as "Maybe", never auto-linked; anyone can stay name-only. Re-importing is safe (attendees dedupe via `sameAttendee()`, which falls back to normalised name). Known limit: spelling variants across rows ("Kulin P Ashar" / "Kulin Ashar") stay separate name-only attendees unless linked to the same person.
- **Recordings added after the fact**: refresher audio via each course's Add audio; rater runs created before the Rater Course set existed have no audio — the Courses page's **Re-sync from sets** fills them (see above).

## Storyline Replacement / Test Versions (`/test-versions`)

Phase 1 of replacing Articulate Storyline as the tool used to author and run
TEAC (Test of English for Aeronautical Communication) speaking tests (full
background: `/home/paul/Programs/Storyline-Replacement/storyline-replacement-
spec.md` and its `Spec Updates/` revision). Branded "Test Versions" in the
nav (bottom of the sidebar, admin-only); folder/component names still say
"Storyline" internally. This phase covers authoring, in-app preview, and
export — **not** the WordPress auth/redirect integration, which is a later
phase.

- **Data model**: a `storyline_tests` doc is a role type (e.g. "Approach"),
  branded "Test Type" in the nav/UI (`StorylineTestsPage`'s heading, "Add
  test type" etc. — only the label changed, collection/component names
  still say "test"); `testType` (a fixed `StorylineTestType` union — Airline
  Pilot, Private Pilot, Ab-Initio Pilot, Rotary Wing Pilot, Aerodrome/
  Approach/Area ATC, Student ATC, ADP Driver, Airport Operations, FISO/
  AFISO) lets the list be sorted by licence/role category independent of
  the free-text `name`. A separate optional `category: 'live' | 'backup' |
  'sample'` field (added 2026-09-12) classifies the Test Type itself by
  delivery purpose — distinct from a `storyline_versions` doc's own
  `versionType`, which classifies individual Versions *within* one Test
  Type. Unset by default (pre-existing Test Types need back-filling by
  hand via Edit — no bulk migration was run). `StorylineTestsPage` gained
  filter dropdowns for both `testType` ("Role" column/filter) and
  `category` ("Category" column/filter), URL-persisted like
  `StorylinePartsPage`'s filters, on top of the pre-existing click-to-sort
  column headers; each `storyline_versions` doc is one immutable-once-published assembly of
  content for that test. The real test content is 4 **Parts**, each a
  globally-shared, pooled unit in its own `storyline_parts` collection (not
  scoped to any Test — matches real cross-role-type content sharing found in
  the TEAC tracking spreadsheet), with `draft`/`published`/`archived` status
  plus `active`/`isBackup` flags, plus an optional `testTypes:
  StorylineTestType[]` — which Test Types a Part is eligible for, not
  mutually exclusive (e.g. a Part 2 might serve both FISO/AFISO and ADP
  Driver, matching the real "W pool spans 7 of 11 types" sharing already
  noted on `StorylinePart`). Undefined/empty means eligible for every Test
  Type — the backward-compatible default, so none of the ~90 Parts that
  existed before this field did needed retroactive tagging. Edited inline
  in `StorylinePartsPage` (a "Test types" action expands a row of toggle
  chips, immediate-persist, no separate save step — same pattern as
  Active/Backup toggles) and filterable there too. `StorylineVersionEditorPage`'s
  Part picker filters its options by the current Test's `testType` against
  each candidate Part's `testTypes` (untagged Parts stay eligible
  everywhere) — an already-selected Part stays visible even if it's since
  been retagged out of eligibility, so an existing draft doesn't silently
  lose its selection. A Version just references one Part per number
  (`partRefs`) and supplies its own whole-test slide content directly.
  `partRefs` is never touched by Publish (only `items`/`status`/
  `publishedAt` are written) so it survives on a published/archived Version
  forever, and the editor page already rendered it read-only once
  `disabled` (`status !== 'draft'`) kicked in — but `StorylineVersionsPage`
  only linked to that page for drafts ("Edit"), so "which Parts did this
  actually use" was answerable only by knowing the URL by hand. Fixed
  2026-09-12: non-draft Versions now get a **View Parts** link to the same
  route instead.
  A single shared `storyline_template/current` doc (`StorylineTemplate`,
  edited on `StorylineTemplateEditorPage`) holds the fixed examiner wording
  as an ordered list of `TemplateSlide`s — `{questions}`/`{topic}` are
  content slots filled per-Version/Part, `[placeholder]` tokens are filled
  once per Test (`StorylineTest.variables`), `notes` is examiner-only
  guidance shown in the player's notes drawer, `candidateInstructions` is
  fixed on-screen text/bullets shown to the candidate for the whole
  duration of that slide's `candidateState` (e.g. Part 2/3's "report the
  message" prompts — supports lightweight `**bold**`/`__underline__`
  markup, no full HTML), `checklistItems` turns an `admin_checklist` slide
  into one checkbox per item (Next disabled until all are ticked), and
  `startsTestTimer` marks the one slide (normally "invite candidate into
  the room") that starts the session timer. `resolveItems.ts` is the single
  function that merges template + Test variables + a Version's whole-test
  content + its 4 Parts' content into the final flat `StorylineItem[]` —
  used identically by Preview, Publish (snapshots the result into
  `version.items`), and Export. It also takes a `testDisplayName` param
  (computed by the caller via `formatTestDisplayName(testName, versionLabel)`,
  added 2026-09-12 — the only field on `StorylineItem` not derived from
  `TemplateSlide`/slot content) for the `accept_reject_test` slide to
  display. Test name and Version label often restate each other ("Airline
  Sample Version" + "Airline Sample Collection"), which read as repetitive
  shown back to back — `formatTestDisplayName` drops the Test name and shows
  just the Version label whenever the two share a leading run of words, and
  falls back to the old `"{test.name}: {version.versionLabel}"` form
  (colon, not em-dash, since 2026-08-18) when they don't overlap (e.g.
  "Airline Pilot" + "020"). Kept as a small standalone function
  (`src/features/storyline/formatTestDisplayName.ts`) ported by hand into
  `functions/index.js` for `getStorylineLiveContent`, same manual-sync
  pattern as `resolveItems.js`. Baked into `version.items` at Publish time,
  so this only affects *new* publishes — an already-published Version (and
  any already-exported zip built from it) keeps whatever text was live when
  it was published; re-publish (Duplicate → fill in → Publish) a Version to
  pick up the improved text.
- **Pages**: `StorylineTestsPage` → `StorylineVersionsPage` (draft/publish/
  duplicate-as-new-draft/archive/delete lifecycle, Part picker, Preview,
  Export; archived versions hidden by default via a "Show archived" toggle,
  added 2026-08-19 — matches Parts Library's toggle below, added for the same
  reason: re-publishing a Duplicate to pick up a code fix, e.g. the
  testDisplayName colon separator, leaves the old published Version behind,
  and those pile up fast). A **Delete** button (added 2026-08-27) shows only
  once a version is archived — a deliberate two-step (archive, then delete)
  so the clutter can be cleared without a stray click nuking a live version;
  it removes only the Firestore doc (any exported zip already on WordPress,
  and any `storylines/versions/<testId>/<id>/` media in Storage, are left
  alone). → `StorylineVersionEditorPage` (whole-test slot-filling + per-Part
  Select). `StorylinePartsPage` (Parts Library,
  filterable by Part number/status/backup/test type, archived hidden by
  default via a "Show archived" toggle since they pile up and rarely
  matter day-to-day). A **Delete** button (added 2026-09-08, mirroring the
  Versions one above) shows only once a Part is archived — hard-blocked
  (not just a confirm dialog) if any `storyline_versions` doc's `partRefs`
  still points at its id, since a version's live preview/export re-resolves
  Parts by id at request time rather than failing loudly on a dangling ref;
  the alert lists which versions to fix first. Once clear, deleting also
  sweeps that Part's `storylines/parts/<id>/` Storage folder (audio/images)
  via `listAll`/`deleteObject` — the Versions delete above doesn't do this
  for its own media, this is the first place in the feature that does.
  → `StorylinePartEditorPage`
  (slot-filling for that Part's slides only). Since 2026-08-20 all of
  Parts Library's filters (Part number, status, backup, test type, search
  text, show-archived) live in the URL (`useSearchParams`, `replace: true`
  so toggling a filter doesn't spam browser history) instead of plain
  `useState`, and the Part editor's back arrow uses real `navigate(-1)`
  instead of a fixed `Link` — so clicking into a Part to edit it and
  going back (in-app arrow or the browser's own Back) restores exactly
  the filter state you left, instead of resetting to defaults. Not
  persisted to the URL: `newPartNumber` (which Part number "New Part"
  will create) and `editingTestTypesId` (which row's tag-editor is
  expanded) — transient per-visit UI state, not filters. **"New Part" now
  navigates straight into the new draft's editor** (added 2026-09-19) instead
  of leaving the admin on the list — the new doc is always `status: 'draft'`,
  so if the Status/Part-number/search filters were left on something else
  (e.g. "Published"), the freshly-created row was silently filtered out of
  view, making the button look completely broken with no console error (it
  had actually succeeded). `StorylineThemeRulesPage`
  (`/test-versions/themes`) manages the shared theme vocabulary and
  unmixable Part-1/4 pairs (see "Dynamic Part-pooling" below).
  `StorylineActivityPage` (`/test-versions/activity`, "Test activity" from the
  Test Types header, admin-only) reads the `storyline_events` telemetry
  stream — a filterable table (event name / free text) with a "group by test
  run" view (collapsible per `runId`, flags integrity events), plus the two
  `config/storyline` notification-email fields (ops / compliance) editable
  inline. Most-recent 500 events; tolerant of both current `{event,…}` docs
  and legacy `{type,subtype,…}` ones. See "Telemetry" below.
  `StorylineMediaCheckPage` (`/test-versions/media-check`, "Check media
  links" from the Test Types header, admin-only, added 2026-09-11 after a
  Storage download-token going stale mid-export) walks every `storyline_parts`
  Part's `slotContent` and every `storyline_versions` Version's frozen
  `items[].media`, dedupes by URL (deliberately — content authors reuse one
  upload's URL across many Parts rather than re-uploading, e.g. a shared
  `vol.mp3` volume-check clip copied into dozens of Part 2s, so one dead
  token can silently break every one of them at once), and ranged-GETs
  (`Range: bytes=0-0` — first byte only, not a full download; matches the
  request shape `bundleMedia()` already relies on working cross-origin)
  each unique URL with 6-way concurrency. Broken ones list every Part/
  Version that references them, so a shared-file break shows its whole
  blast radius in one row instead of one failed export at a time. Source
  labels include the *slide's own label* (fetched from
  `storyline_template/current` and joined by slide id for Parts, read
  straight off `item.label` for Versions) — added 2026-09-11 after the
  first version's labels collapsed a Part 3's 4 audio-bearing slides
  (Example, Set 1/2/3) into indistinguishable "recording 1" rows with no
  way to tell which Set was actually broken. **A draft Version's media is
  also live-resolved** (same `resolveItems()` call `handlePreview` uses,
  fed `version.partRefs` looked up against the already-fetched Parts) —
  `items` is only populated by Publish, so relying on it alone made this
  page structurally blind to any draft, including a Part swap made mid-fix
  (a real gap: a still-broken shared clip in one draft went unflagged while
  the admin was actively working around it). Published/archived Versions
  still check their frozen `items` as-is — that's the file that actually
  got exported, deliberately not re-resolved fresh. Each
  broken row has a **Fix** action, which scrolls the fix panel into view
  (the broken-links table can easily run to 50+ rows, so without this a
  click on an early row opened a panel entirely off-screen and looked like
  it did nothing): **Upload replacement** uploads straight to
  `storylines/shared-media/{timestamp}_{filename}` — deliberately not any
  one Part's own folder, since this fix is for URLs that got reused across
  many Parts/Versions in the first place, so a future Part deletion
  elsewhere can never take the replacement out from under everything that
  now depends on it too — or paste a URL you already have. **Preview
  changes** does a read-only scan showing exactly which Parts/Versions
  would change, then **Apply** whole-field-replaces `slotContent`/`items`
  on just those docs in one `writeBatch`. Deliberately edits
  published/archived Versions' frozen snapshots directly rather than
  routing through Duplicate → Publish — an explicit exception to the
  immutability convention elsewhere in this feature, accepted for dead-link
  repairs on low-stakes sample/backup content (confirmed 2026-09-11); don't
  extend this pattern to real content edits. `storage.rules` needs
  `storylines/shared-media/{fileName}` (admin read/write) for the upload to
  work — deployed separately from the app via `firebase deploy --only
  storage`, same as any Firestore rules change.
  `StorylineTestContentEditorPage` (`/test-versions/:testId/content`, "Content"
  from the Test Types list) is the whole-test-slide equivalent of
  `StorylinePartEditorPage`, also part of the dynamic Part-pooling work
  below. A published Version or Part's
  *content* is read-only — edits require "Duplicate" to spin up a new draft
  — but a Part's `label` can be renamed regardless of status (it's
  organizational metadata, not test content, so renaming doesn't touch the
  immutability guarantee); mainly useful to clean up a Duplicate's default
  "(copy)" name. Publish is blocked with a specific list of what's missing
  if any of that Part's tagged slides are missing required content
  (`partCompleteness.ts`'s `missingPartContent()`, checked against the
  template's slotSpec for topic/questions/images/audio/volumeCheck).
  **This only guards content authored *after* a requirement existed** — a
  slotSpec field added to the template later (e.g. Part 2's volume-check
  clip) never gets retroactively enforced against Parts already published
  before that change, since published Parts are immutable. Since 2026-08-18,
  every row in the Parts Library table (draft or published) shows a
  "N missing" destructive badge whenever `missingPartContent()` finds a gap
  against the *current* template, specifically so an old Part that predates
  a requirement is visible without having to Duplicate it just to find out
  — the fix is still Duplicate → fill in the gap → Publish the copy, this
  just makes it obvious which ones need it.
  On the field-order confusion this surfaced: Part 2's Section 1 slide
  needs both a volume-check clip and the main recording, and the upload
  form used to list the "Recording" field *above* "Volume check clip" even
  though the slide's own script always plays the volume check first
  (`{volumeCheck}` precedes `{audio}` in scriptText) — easy to fill in
  backwards. Fixed by rendering volume-check first everywhere this slot
  pairing appears (`StorylinePartEditorPage.tsx`, `StorylineVersionEditor
  Page.tsx`, `StorylineTestContentEditorPage.tsx`) and relabeling it
  "Volume check clip (played first, before the recording below)".
- **Cross-Part media-reuse delete guard (2026-09-11)**: root-caused a real
  incident — a shared `vol.mp3` volume-check clip's download URL had been
  copy-pasted (not re-uploaded) into ~49 other Parts' own `volumeCheck`
  fields to avoid duplicate uploads of a tiny reused clip, plus baked into
  9 published/archived Versions' frozen snapshots. `handleDeleteArchived`'s
  only pre-delete check was "does any Version's `partRefs` point at this
  Part" — it had no way to see the copy-pasted-URL reuse, since that's not
  a tracked reference anywhere, just a matching string. Deleting the
  "unreferenced" owning Part wiped its Storage files (via `listAll` +
  `deleteObject`) and broke every one of those 49+9 at once, silently,
  with a 403 "Permission denied" surfacing later on whatever tried to
  fetch the dead URL next (see `StorylineMediaCheckPage` below, built to
  diagnose exactly this). Fixed: `handleDeleteArchived` now also collects
  every media URL the Part's own `slotContent` holds and blocks the
  delete — same hard-block posture as the existing `partRefs` check — if
  any *other* Part's `slotContent` or any Version's frozen `items[].media`
  contains one of them, naming what's sharing it. Doesn't (can't) guard
  against a file deleted manually via the Firebase Console outside the
  app. The underlying reuse-by-URL habit is otherwise unchanged and still
  supported — this only stops it from being invisible at delete time.
- **Access**: `storyline_tests`/`storyline_versions`/`storyline_parts`/
  `storyline_template`/`storylines/` Storage are admin-only for read *and*
  write (unlike `test_bank`'s `isSignedIn()`-read — test content should stay
  confidential, and the exported player never queries Firestore directly).
  Storage's `isAdmin()` checks an `admin: true` Auth custom claim (synced
  from `people.role` by the `syncAdminClaim` Cloud Function) rather than a
  cross-service Firestore read — see "Gotchas" below.
- **Player shell** (`player-src/` at the repo root, sibling to `src/`, its own
  minimal `tsconfig.json` — deliberately outside the main `tsc -b` graph):
  `examiner.html`/`examiner.ts` is a single-slide-at-a-time navigator (one
  large fixed-size card headed by the slide's authored `label`, a segmented
  progress bar, the TEAC logo in the header, Back/Next — see "Brand fonts and logo" for the layout) and
  `candidate.html`/`candidate.ts` builds one panel **per distinct
  `candidateState`** (not per item — several slides can share one state,
  e.g. Part 3's four sub-slides all stay on "Task3", so items are grouped
  and whichever one in the group actually has images/`candidateInstructions`
  is used, rather than stacking duplicate panels on top of each other at the
  same fixed position) — an image row if the slide has images, the slide's
  `candidateInstructions` (bullets/bold/underline, transcribed from the old
  system's actual candidate-screen slides) if it has those, or the TEAC logo
  (`player-src/assets/teac-logo.png`, a local copy so the exported zip stays
  self-contained) as a fallback rather than the raw internal `candidateState`
  key, which was never meant to be candidate-facing — and toggles visibility
  on incoming messages. An always-present brand panel (`__brand__`) is shown
  on first load and whenever the current slide has no panel of its own, so
  the candidate window shows the TEAC logo straight away instead of sitting
  blank behind just the online-status dot — the accept/reject, test-data,
  room-setup and examiner-preview slides carry no `candidateState`, so
  `examiner.ts` now sends `__brand__` for them (both on Next/Back and in the
  `ready` reply) rather than leaving the previous slide's panel on screen. When a slide shows more than one
  image at once (e.g. Part 4's "both pictures"), each one is tagged A, B, …
  on both the examiner and candidate screens so everyone can unambiguously
  refer to "picture A" vs "picture B"; on the examiner screen a thumbnail
  can also be clicked to pop out to near-full-viewport size (a `position:
  fixed` clone animated from/to the thumbnail's own on-screen rect — a FLIP-
  style animation, not a generic centered lightbox) and clicked again (or
  the backdrop) to collapse back to exactly where it was. No React or
  Firebase dependency, so an exported test runs standalone. Sync is via
  `BroadcastChannel` (replacing the old system's fragile direct cross-window
  JS reference); both windows independently load the same item list at
  startup, and the channel carries the runtime "advance to state X" signal,
  sent automatically on every Next/Back — there's no separate "Show"
  action. `candidate.ts` also posts a `ready` message once its panels are
  built (on first load *and* every reopen) — `examiner.ts` replies with the
  current slide's state directly, so a (re)opened candidate window shows
  the right panel immediately instead of sitting blank until the next
  slide transition (a real bug: opening the candidate window mid-slide
  previously showed nothing until the next Next/Back click, since nothing
  had re-sent the already-current state to the newly-loaded page).
  Audio plays from the **examiner's own console** (everyone in the room
  hears it via one set of speakers, matching the real in-person, single-room
  setup). Only one clip may be active at a time across the whole console —
  starting one disables every other clip's Play button until it's
  explicitly Stopped or finishes on its own (pausing does not free the
  slot up; Pause toggles pause/resume in place on the active clip, with a
  pulsing indicator dot while playing). **Play counter + soft lock
  (reworked 2026-09-01)**: a clip shows a counter *only* when it carries a
  `maxPlays` — `resolveItems` attaches that to the real response recordings
  only, never a `volumeCheck` clip, a Part 3 example, or an `audio: 'set'`
  intro, so those render with no ticks/count and replay freely. A limited
  clip shows `N/M plays` + ✓ ticks (red ❗ if it somehow goes over), and at
  the limit the Play button greys out (`.audio-locked`). A bare **`↻` glyph**
  (`.audio-again` — no label, no border/fill, tooltip only, deliberately
  un-advertised) re-arms exactly one more play and records it (`logEvent` +
  `track('audio_replay_limit', … override …)` in the real player,
  `audio_replay_limit` log line in practice). Replaces the old
  fire-after-the-fact `window.alert`. `slotSpec.maxPlays` is editable
  per slide in the Template editor (blank = unlimited); Part 3 Example's
  default `maxPlays: 2` was removed from `templateSeed.ts` (needs a template
  reload to reach live). Next
  is disabled until every audio clip on the current slide has actually
  completed at least once, except in Preview mode, which bypasses this so
  an admin can click through freely while the candidate window still tracks
  the current slide. A header volume slider scales every clip's playback
  volume live. The interlocutor `notes` sit in a **docked side panel
  (`.notes-panel`), shown by default** next to the script (the two fill the
  widened shell) — a "Hide Notes" button collapses it and brings back the
  header "Notes" button (toggle = `.notes-hidden` on `.examiner-shell`);
  below 1000px they stack. Changed 2026-09-01 from a collapsed slide-in
  drawer, on interlocutor feedback that the Part 2/3 prompt questions and
  prompting guidance were too easy to miss when hidden. Script styling follows the old Storyline convention so the
  two kinds of text are visually distinct: **what the interlocutor says
  aloud** (`.slide-text`/`examinerText`, and the compiled Part-preview
  questions in `.preview-highlight`) renders royal-blue (`#00107a`) italic,
  while **instructions to the interlocutor** (the `#notes-content` drawer)
  renders black. Royal-blue italic is reserved for spoken words only: a
  stage direction written inside a script-text line — something to *do*, not
  say — is wrapped in `[[ double brackets ]]` (double, so it never clashes
  with single-bracket `[placeholder]` author-fill tokens in the same field);
  `renderScriptText()` strips the brackets and renders it upright/black via
  `.stage-direction` (shared `markup.ts`, used by both `examiner.ts` and
  `practice.ts`). A run of `- ` lines (the shape the resolver emits for
  every `{questions}` slot) is rendered by `renderScriptText()` as a real
  `<ul class="script-questions">` with hanging **black** bullets drawn as a
  `::before` (so the marker colour is independent of the still-blue-italic
  question text); the compiled Part-preview question lists
  (`.preview-questions`) get the same black-bullet treatment. The Part-preview
  `Topic:` line keeps `.preview-topic` → black (a category label, not
  spoken), even though the questions under it stay blue. The blue-chrome setup screens override `.slide-text` back to
  upright white so it stays legible on the solid blue block. On the
  candidate screen, a `candidateInstructions` line written wholly in
  `[ brackets ]` (e.g. "[ Take notes to explain the details. ]") is treated
  as a secondary "how to do the task" note — indented (`.candidate-instruction-note`),
  keeping the author's line colour — and the candidate instruction body text
  is set at `4rem` for second-monitor legibility (bumped from an original
  `1.95rem` over several rounds — see the 2026-09-04 entry below for why).
  A continuous timer starts the moment the slide tagged
  `startsTestTimer` is reached and runs for the rest of the session; a
  slide's own `timing.prepSeconds`/`responseSeconds` (if set) auto-starts a
  second countdown the moment that slide becomes current — purely
  informational, it never gates navigation. A slide can also declare
  `previewParts: [1, 4]` etc. to compile the actual topic/question content
  already authored for those Parts into a visually distinct block on its own
  slide (bold+italic, extra paragraph spacing — `StorylineItem.previewContent`,
  kept structured rather than flattened into `examinerText` specifically so
  the player can style it) — e.g. an "examiner preview" slide shown before
  the test starts, with `previewExclude` letting individual Part-tagged
  slides opt out of appearing in any such compilation (e.g. Part 4's
  picture-interview slides are excluded — those questions depend on seeing
  the images live, so only the closing discussion questions are worth
  previewing in advance).
  **Timers reworked 2026-09-01** (interlocutor feedback): three chips in the
  header — the continuous session clock (unchanged), a green **per-Part
  elapsed clock** (`#part-timer`, "Part N · MM:SS") that (re)starts whenever
  `item.partNumber` changes and hides on non-Part slides, for pacing Part 1
  / Part 4 against their "~N minutes" budgets (`TIMED_PARTS = {1, 4}` — Parts
  2/3 run on fixed recordings, no paced budget); and the per-slide
  prep/response timer, which **no longer auto-starts** — a `▶ Start` /
  `↻ Reset` button (`#slide-timer-btn`) lets the interlocutor start it at
  the scripted "...starting now". **Prep** counts *down* from `prepSeconds`
  (red at 00:00); **Response** counts *up* from 0 and goes red once it
  passes `responseSeconds` but keeps running — a soft guideline (e.g. "up to
  40s for higher-level candidates"), not a hard stop. `runPrepCountdown()` /
  `runResponseCountUp()` in both players. `partNumber` is now carried onto
  `StorylineItem` by both `resolveItems` copies (was dropped before); the
  ready-but-unstarted timer shows dimmed (`.exam-timer-ready`). `nextButtonLabel` overrides the Next button's
  text/prominence for one slide only (e.g. "START TEST" on the last
  pre-test slide, styled bigger via `.next-btn-prominent`), reverting to
  the default "Next ▶" on the following slide.
  **Gotcha — editing the template is safe, *reloading* the seed is not**:
  `notes`, `startsTestTimer`, `previewParts`, `previewExclude`,
  `nextButtonLabel`, and `volumeCheck` are all fields on `TemplateSlide`,
  authored per-slide in the Script Template editor (`/test-versions/
  template`) — not in `templateSeed.ts` (that file only seeds the *first*
  "Load example script" click; it never updates a template already saved to
  Firestore). A template saved before one of these fields existed simply
  won't have it set on any slide until an admin opens the affected slide(s)
  and sets it. "Load example script" (`loadExampleScript()` in
  `StorylineTemplateEditorPage.tsx`) now preserves each slide's existing
  `id` when its `label` matches an existing slide, specifically so
  `StorylinePart`/`StorylineVersion` slot content — which is keyed by slide
  id, not label — doesn't get silently orphaned by a reload. Before this
  fix, reloading the seed to pick up new fields assigned every slide a
  fresh random id, breaking every Part/Version's already-authored questions
  and media (nothing was deleted, but `slotFor()` in `resolveItems.ts`
  could no longer find it — a real incident, repaired via a one-off script
  matching old keys to new ids by content shape/filename). If this ever
  recurs (e.g. a slide's `label` was also renamed in the same reload, so
  the matching can't find it), the fix is the same: match each Part's
  `slotContent` keys to the new template's slide ids by shape (which slide
  has images vs questions vs which audio filenames) and rewrite the keys.
  **Version history (2026-09-02)**: `handleSave()` now also writes the whole
  `{slides, theme}` to `storyline_template/current/history/{id}` on every
  save (`savedAt`/`savedByUid`/`savedByName`/`label`/`pinned`) — best-effort,
  the main `setDoc` of `current` isn't blocked by a failed snapshot. The
  `TemplateHistoryPanel` on the editor lists them newest-first with
  pin/label/delete and **Restore** (loads the snapshot into the editor
  state — not an immediate write — so it's reviewed then Saved, which
  snapshots it again; a confirm warns that restoring one from before a
  slide was added/renamed can unlink that slide's Part content, same
  slide-id-keying hazard as above). `firestore.rules` gained a
  `storyline_template/{doc}/history/{id}` match (admin read/write) — needs
  `firebase deploy --only firestore:rules` to take effect.
- **Pre-test gated screens** (3 seed slides, transcribed from the old
  system's real start-of-test screens): `accept_reject_test` shows
  `item.testDisplayName` with Accept/Reject buttons in place of the normal
  nav bar — Accept advances, Reject confirms then calls `endSession()`
  (clears the slide card, hides the nav bar, and makes every button
  handler a no-op for the rest of the session — recoverable only by
  re-launching Preview/export); in Preview mode Reject just logs instead,
  since preview is for free exploration. `test_data_confirm` renders 4
  **read-only** fields (Centre Name/Test Number/Examiner Name/Candidate
  Name — not editable inputs since 2026-08-20, previously was, see below)
  + an agree-to-terms checkbox, gated the same way as audio (Next disabled
  until the checkbox is ticked, bypassed in Preview).
  **Corrected 2026-08-20, was a real regression from the old Storyline
  system, not a deliberate "wait for Phase 2" placeholder as previously
  documented here:** the real WordPress booking-accept flow
  (`getTestUrlByTestVersion()` in `Front-End-master/functions.php`, a
  sibling repo, unrelated to and unmodified by this app) already builds
  the launch URL with the real centre name/examiner's WP display name/
  candidate's WP display name/test GUID as `tc`/`in`/`cn`/`id` query
  params, looked up from the database at accept-time — and `examiner.php`
  already validates them server-side (the `check` hash *is* an MD5 over
  exactly these four values) before the page even loads. The old Storyline
  content read these same params directly into a read-only "confirm your
  details" display (verified against the checked-in old exports under
  `Storyline-Replacement/interlocutor-tool-master/`); examiner.ts's
  client-side JS just never read them, so the migration silently
  regressed this to blank hand-typed inputs. `getParams()` (`session.ts`)
  now also parses `tc`/`in`/`cn`/`id` into `centreName`/`examinerName`/
  `candidateName`/`testNumber`; `liveFields` in `examiner.ts` is set
  directly from these at module load (no longer mutated on Next-click,
  since there's nothing left to capture — it's `const` now). Undefined in
  Preview (no real booking behind a preview) — shown as `—` rather than
  "undefined". This was deliberately **not** made editable — the point of
  this screen was always a "is this actually Bob's test, not John's"
  identity sanity check (a separate paperwork process already covers name-
  spelling accuracy), so a read-only display matching the old system is
  the correct fix, not a pre-filled-but-editable compromise.
  `applyLiveFieldSubstitutions()` still fills the same `{Centre Name}`/
  `{Test Number}`/`{Examiner Name}`/`{Candidate Name}`/`{Date}` tokens into
  `examinerText` at render time for every slide (e.g. the Preamble), just
  now sourced from `liveFields` set once at boot instead of typed input.
- **Build**: a *separate* `vite.config.player.ts` (multi-page, content-hashed
  asset names via a manifest, `outDir` pointed straight at `public/player-
  shell`) builds this shell. Wired as an npm `prebuild` script, so `public/
  player-shell/` can never drift from `player-src/` source — safe because it
  never touches `dist/` beyond what the main build's static-asset copy
  already does, and `.github/workflows/deploy.yml` only FTPs `dist/`.
  Content-hashed (not fixed) filenames specifically so a browser can't keep
  serving a stale cached copy after a deploy — this shell changes
  constantly during active development, and a fixed filename with no
  explicit Cache-Control header on the production host caused a real,
  multi-round debugging saga (a "fix isn't showing up" report that was
  actually just a stale-cache issue, not a code bug — see
  `vite.config.player.ts`'s comment for the full history).
  **Offline media guarantee (2026-09-02)** — `player-src/shared/preloadMedia.ts`:
  `preloadMediaToBlobs(items, onProgress)` fetches every recording/picture
  into an in-memory **Blob** (4 tries each, `cache: 'force-cache'`, **capped
  at 4 concurrent fetches** since 2026-09-19 — firing all 20-30+ of a real
  test's media requests at once blew past the browser's ~6-connections-per-
  host limit, so files queued behind each other could burn through all 4
  retries just waiting for a turn, surfacing as "could not be cached" for a
  perfectly reachable URL under load — this is why a flagged clip always
  played fine when checked individually with no contention. Distinct from,
  and not caught by, `StorylineMediaCheckPage`'s link checker, which only
  flags genuinely-dead Storage tokens),
  `applyMediaBlobs()` rewrites the item URLs to `URL.createObjectURL()`
  copies (kept for the page's life, never revoked). examiner.ts/practice.ts
  run this on boot while the examiner works through the pre-test screens;
  the **"START TEST" button (the `startsTestTimer` slide's Next) stays
  disabled** — via `mediaState !== 'ready'` in `updateNavState()` /
  `mediaGateBlocks()` — until every asset is cached (`#media-preload`
  progress strip). If some asset can't be fetched after retries
  (`mediaState === 'partial'`) the gate holds with a **Retry** and an
  explicit **"Start without them"** (logged `media_preload_waived` /
  best-effort). The whole `Map<url, Blob>` is pushed to the candidate window
  over the BroadcastChannel (`{type: 'media'}`), re-sent on every `ready`
  handshake, so Part 4 pictures are covered there too — even if the
  candidate window is reopened after the network is gone. Preview isn't
  gated. This supersedes the old fire-and-forget `preloadAllMedia()` cache
  warming; it's a real guarantee once START TEST unlocks, short of the
  first load itself and the browser being told to keep the Blobs.
- **Preview**: `useStorylinePreview.ts` writes the resolved items to
  `localStorage` under a random per-launch session ID and opens `player-
  shell/examiner.html?preview=1&session=…` — the *exact* same built artifact
  used for export, so there's no drift between what's tested and what's
  shipped.
- **Look & feel** (`StorylineTheme` on `StorylineTemplate.theme`, built
  2026-07-30): a deliberately small, fixed set of admin-configurable knobs
  — logo height, accent color, slide max-width, slide min-height — not
  arbitrary CSS, to keep every version looking coherent rather than risking
  admins producing something broken/inconsistent. Edited in a "Look & feel"
  panel on `StorylineTemplateEditorPage`, applied by the player as CSS
  custom properties (`applyTheme()` in `player-src/shared/applyTheme.ts`,
  called once on load) — `player.css`'s relevant rules read `var(--x,
  <built-in-default>)`, so an unset field just falls back cleanly. Kept as
  a *separate* file from the item data rather than a field on it — Preview
  writes it to its own `localStorage` key (`themeStorageKey()`), Export
  writes a sibling `theme.json` in the zip (not baked into `version.json`)
  — so an export built before this feature (no `theme.json` at all) falls
  back to every default exactly the same way an unset field does. Bumped
  the built-in defaults themselves at the same time (logo 56→84px, slide
  max-width 960→1100px, slide min-height 560→640px) as a "tidy up the first
  few slides" pass.
- **Export** (the legacy, still-live one-zip-per-Version path used by the
  Practice/example-test flow — the dynamic Part-pooling exports are a
  separate set of functions in the same file, documented under "Dynamic
  Part-pooling" below): `exportStoryline.ts` reads `public/player-shell/.vite/
  manifest.json` (emitted by the player build) to discover every built file
  without hardcoding filenames — walking each chunk's `imports`, `css`, *and*
  `assets` (the last covers static files like the candidate logo that a
  chunk references but doesn't import as a module; easy to forget since only
  `imports`/`css` mattered before player-src had any static assets) — zips
  them with `jszip` alongside a generated `version.json`. `bundleMedia()`
  downloads every image/audio URL referenced across the version's items
  exactly once (deduped by URL — combo-image slides always reuse an
  earlier slide's upload) and embeds them in the zip under `media/`,
  rewriting `version.json` to reference those local relative paths instead
  of the live Firebase Storage URLs — reverses the originally-decided
  no-offline-first posture, since once uploaded next to `examiner.php`
  every asset loads same-origin from the WP host itself rather than
  depending on Firebase Storage staying reachable during a real sitting.
  Dedup is keyed by the in-flight *promise*, not the resolved filename —
  items are processed concurrently, so two slides sharing one URL could
  otherwise both pass the "already downloading?" check before either
  fetch resolves and embed the same file twice under different names.
  `examiner.html` is wrapped into `examiner.php` with the exact PHP access
  gate the old Storyline exports had prepended by hand (WP session +
  booking `check` hash + `administer_tests` capability — see
  `Storyline-Replacement/storyline-replacement-spec.md` §"Path A") baked in
  automatically, so nobody has to remember to copy-paste it per export.
  `candidate.html` is left unwrapped — it's only ever opened via
  `window.open()` from inside the already-gated examiner session, never
  navigated to directly, so it never needed its own gate either. A
  generated `HOW-TO-ACTIVATE.txt` in the zip walks whoever uploads it
  through the two remaining manual steps (upload the folder, add one
  `wp_teac_test_versions` row) — deliberately the *only* things that stay
  manual; WordPress's existing booking/random-assignment/exposure-tracking
  logic needs zero changes, since it only ever sees "a Test_id has a
  TestUrl," not which tool built the content behind it.
- **Ungated Versions** (built 2026-08-04, restricted to Practice-only
  2026-08-06, `StorylineVersion.ungated`): a per-Version toggle ("Make
  ungated"/"Make gated" on `StorylineVersionsPage`, metadata not content —
  safe regardless of publish status) for exports that don't have a real live
  booking behind them. Exported as a separate `flags.json` alongside
  `version.json`/`theme.json` — same "absent file = today's default
  behavior" pattern as `theme.json`, so every already-deployed export keeps
  working unchanged. In the player, an ungated export behaves like Preview
  for the Next-button confirmation gating only (`bypassesGating()` in
  `examiner.ts` — Next is never blocked waiting for audio-completion,
  checklist-ticking, or the Test Data Confirm fields) — deliberately **not**
  the same as Preview everywhere: violation/completion reporting and the
  Accept/Reject screen's session-lock still fire normally, since (unlike
  Preview) an ungated export might genuinely be run outside the admin app.
  A small amber "UNGATED" badge appears in the player header whenever this
  is active, so nobody mistakes the run for a fully-gated real exam. Scoped
  to the legacy per-Version export path only — the dynamic Part-pooling
  path (`loadDynamicItems()`) doesn't fetch `flags.json` at all, since
  there's no per-candidate "skip gating" concept there yet.
  **Hard restriction added 2026-08-06**: only `versionType === 'practice'`
  versions may ever be ungated — `handleToggleUngated` is a no-op and the
  "Make ungated" button is disabled for Live/Backup versions, and switching
  a version's type away from `'practice'` force-sets `ungated: false` in
  the same write. Real exams (Live) and backup-examiner copies (Backup)
  must always ship gated — the way an admin checks a Live/Backup version's
  flow without gating is Preview, which already bypasses gating
  unconditionally (`bypassesGating()` is `isPreview || isUngated`) without
  ever touching that version's real `ungated` flag or its exported artifact.
- **Version type — Live/Backup/Practice (built 2026-08-06,
  `StorylineVersion.versionType`)**: a per-Version category, undefined
  treated as `'live'` (backward-compatible default). Set via a small picker
  next to "New draft" on `StorylineVersionsPage` (carried over on
  Duplicate), and changeable afterward via the same Type column — metadata,
  not content, so free to change regardless of publish status like
  `isBackup`. Two effects: choosing `'backup'` unlocks `isBackup`-flagged
  Parts in that Version's Part picker on `StorylineVersionEditorPage`
  (normally excluded from the `'live'`/`'practice'` picker entirely, with
  no override — a `'backup'` version is exactly where reserve Parts
  belong); `ungated` is now hard-linked to type (see above) — `'practice'`
  defaults it on and allows toggling, `'live'`/`'backup'` force it off and
  disable the toggle entirely. `versionType === 'practice'` now also
  branches export behavior — see the next entry.
- **Self-service Practice player** (built 2026-08-06, redesigned same day to
  restore the two-window shape, `player-src/practice.ts`/`practice.html`,
  exported via `exportStorylinePractice()` in `exportStoryline.ts`): a third
  player-src entry point, alongside examiner.ts/candidate.ts, for
  `versionType === 'practice'` Versions — `handleExport` on
  `StorylineVersionsPage` branches to it automatically, Live/Backup keep
  going through `exportStorylineVersion()` unchanged. Mirrors the real
  exam's two-window shape on purpose (so practicing feels like the real
  thing) — this window drives audio/text/controls/timers, and opens a
  genuine `candidate.html` popup for the actual images, reusing that file
  completely unmodified (`bundlePracticeShellFiles()` bundles it alongside
  `story.html`) since it has no WordPress calls or violation reporting of
  its own to strip. What's actually stripped: no violation reporting at
  all — not even "candidate window closed", which examiner.ts reports but
  practice.ts's `updateCandidateStatus()` deliberately doesn't — no
  `reportStorylineEvent`/WP `callSendStats`/`callRejectTest` calls, no
  Next-button gating (always enabled), no PHP gate at all (ships as plain
  static `story.html` — the filename intentionally matches the old pre-
  RaterSystemNew Storyline system's sample-test convention). Booking-only
  slide kinds `test_data_confirm`/`admin_checklist` are filtered out
  entirely (`SKIPPED_KINDS`); `accept_reject_test` is kept but re-rendered
  as a non-interactive intro (`renderIntro()`, `BRANDED_KINDS`) — the same
  blue/white branded chrome (logo strip) the real exam gives its pre-test
  screens, showing `testDisplayName` plus a plain-language "this is a
  sample, nothing is recorded" note, instead of real accept/reject controls
  that only mean something against a real booking. Images render as small
  reference thumbnails in this window (`.exam-thumbs`, same sizing as the
  examiner console) — the actual full-size copies are on the candidate
  window, same split as the real exam. Also keeps: linear Next/Back,
  per-slide script text + freely-replayable audio, prep/response and
  session timers (informational only, ported unchanged), `previewParts`
  content, click-to-zoom on the reference thumbnails. The export zip also
  bundles `HOW-TO-PUBLISH.txt` and a starter `home.html` — see the next
  entry. All the "complex stuff" (violation tracking, exposure/part-
  counting, the WP booking gate) stays scoped to Live/Backup exports only,
  per explicit design intent.
  **Play-count cue + practice event log (added 2026-08-31)**: the practice
  console tallies completed plays per clip and shows the same green ✓
  ticks + "N plays" (or "N/M plays" when the slide sets `slotSpec.maxPlays`,
  with a red `❗` past the limit) that the examiner console shows, plus a
  collapsed "Event log" panel (`<details class="log-panel">` / `#event-log`,
  reusing examiner.html's markup and CSS) fed by a local `logEvent()`. There
  is **no** `track()`/telemetry counterpart in practice.ts — nothing is sent
  or persisted, and nothing gates Next or pops a modal.
  **Verbose telemetry mirror (2026-09-01)**: `logEvent(event, detail)` was
  widened so the panel now reproduces the *full* event stream a real (Live)
  test sends to `storyline_events` — `session_start`/`session_end`,
  `slide_view` on every navigation, `navigate`, `audio_play`/`audio_paused`/
  `audio_resumed`/`audio_stopped`/`audio_ended`/`audio_replay_limit` with
  attempt & running counts, `candidate_window_opened`/`connected`/`closed`,
  `notes_opened`/`closed`, `volume_changed`, `timer_started`/`timer_expired`,
  `test_timer_started`, `image_zoomed`/`image_zoom_closed`,
  `connectivity_offline`/`online`, `test_finished`. Each line leads with the
  canonical telemetry name (`.log-event`, blue monospace); a `.log-note`
  header in the panel spells out that a real sitting streams every line to
  the server stamped with run id / centre / test / examiner / candidate,
  while the practice run stores nothing. Built for showing an evaluator what
  a live test captures.
  **Script spacing (2026-08-31)**: `.slide-text`/`.audio-controls` sibling
  transitions in `player.css` now get `margin-top: 1.4em` so consecutive
  scripted blocks (and the audio console between them) are clearly
  separated — shared CSS, so it lands in the examiner and candidate players
  too. Heading/preview rhythm is untouched. Follow-ups same day: `appendText()`
  in `examiner.ts`/`practice.ts` now `.trim()`s each `{audio}`/`{volumeCheck}`
  split segment so a marker no longer injects an extra leading/trailing blank
  line on top of that 1.4em gap (authored blank lines *inside* a segment are
  kept); `.slide-text .script-questions` margin-top went `0.2em`→`1em` for a
  clear line's gap before in-script `{questions}` bullet lists; and
  `templateSeed.ts` gained blank lines at a handful of spots in the Part 2
  intro / Section 1 / Section 2 and Part 4 Picture ALPHA scripts (a template
  **reload** in the editor is needed to pull these into the live
  `storyline_template/current` — label-matched so slot content is preserved).
  **Practice export re-resolves live (2026-08-31)**: `handleExport` in
  `StorylineVersionsPage` now passes a freshly `resolveItems()`-d list into
  `exportStorylinePractice(test, version, theme, liveItems)` instead of
  relying on the frozen `version.items` snapshot, so a Script Template edit
  reaches a re-exported Practice zip **without** the Duplicate → Publish →
  Export round-trip. `handlePreview` matches (published Practice versions now
  preview live too). Live/Backup are unchanged — they still ship the
  immutable published `version.items`, since that's audited exam content.
  **Finish button (added 2026-08-18)**: `endSession()` now appends a
  "← Back to sample tests" link (`.session-ended-back`) to
  `BACK_TO_INDEX_URL = '../index.html'` — every Practice export unpacks
  into its own subfolder one level under the shared index/home.html (see
  `HOW-TO-PUBLISH.txt`), so "one level up" is always correct regardless of
  which folder a given export ends up named. examiner.ts's real-exam
  `endSession()` deliberately doesn't get this link — a real exam ends with
  an examiner already there, not a solo visitor who needs somewhere to go.
  **Suppressed for training runs (2026-09-04)**: `endSession()` now skips
  the "← Back to sample tests" link when `trainingRun`. Real trigger: it
  was clicked at the end of a training-run test and 404'd, which is how the
  live `lenguax.com/sample/index.html` was discovered missing — but a
  training run isn't one of the candidate-facing tests on that board and
  shouldn't route back to it regardless of whether the file exists. A plain
  Practice export keeps the link.
  **Notes panel**: `item.notes` shows in the docked `.notes-panel` (shown by
  default, "Hide Notes" to collapse) — same as the examiner player after the
  2026-09-01 rework described above; practice.ts logs `notes_opened`/
  `notes_closed`.
  **Batch of interlocutor fixes (2026-09-01)**: audio counter/lock now
  render only for clips with a `maxPlays` (volume check, Part 3 example and
  set intro replay bare); at the limit Play greys out with a "↻ Play again"
  override. Candidate window: `div.polaroid img` gets `max-height: 86vh` +
  `object-fit: contain` so a portrait picture (Part 4 ALPHA) no longer
  overflows the second monitor, and `.candidate-logo` is much larger
  (`min(80vw, 860px)`) on logo-only screens. `.preview-highlight` questions
  dropped to normal weight to match the in-script `{questions}` style.
  `templateSeed.ts` gained further blank lines in the Part 2 Intro /
  Section 1 scripts (needs a template reload to reach live).
  **Candidate-instructions text size (2026-09-04, Ben)**: a fixed rem size
  read fine on a laptop but too small on a wall-mounted second monitor
  viewed from across the room. `.candidate-instructions` font-size went
  1.95rem → 2.6rem → 3rem → 4rem. A container-query/`cqw`-based fluid-scaling
  version (font size proportional to `div.polaroid`'s own measured width)
  was tried in between and reverted same day — real-content testing found
  Part 3's longer instruction block ran off the top/bottom of the screen at
  the sizes it produced on a wide window, and it was more moving parts than
  the problem needed. `div.polaroid` briefly gained `max-height: 90vh` +
  `overflow-y: auto` as a safety net for a too-tall instruction block, then
  that was reverted too the same day — a candidate screen shouldn't scroll,
  full stop, regardless of content length. Landed: a plain fixed `4rem`,
  `div.polaroid` back to exactly its original rules, no overflow handling.
  If a future instruction block runs long enough to overflow at `4rem`, the
  fix is shorter script text for that slide, not player-level scrolling.
  **Fit-to-window candidate panel (2026-09-08, after 10" secondary-screen
  trial)**: superseded all of the above. `div.polaroid` is now `position:
  fixed; inset: 0` — the panel *is* the window, no 70%-width card, no
  centring margin, minimal `vmin` padding — so content images and the logo
  fill the screen. Each image sits in an `.image-frame` that
  `fitImageFrames()` in `candidate.ts` sizes in px (on image `load` + on
  render + debounced `resize`) to the largest box of the image's own aspect
  ratio that fits its cell — so the frame *is* the rendered picture: it
  scales **up** to fill a big wall-mounted screen (plain `max-width/height`
  won't enlarge a smaller source), and the A/B label (`position: absolute`
  in the frame) pins to the image corner instead of floating in the cell's
  letterbox area. (A CSS `aspect-ratio` + `height: 100%` version was tried
  first but won't shrink the definite height back when `max-width` clamps,
  so the frame stayed full-height and the label kept floating.) `.candidate-
  logo` is `width/height: 92%/88%; object-fit: contain` for the same
  scale-up reason. Two-up A/B pictures each take half the width (stack on a
  portrait/squarish window, `@media (max-aspect-ratio: 11/10)`). Text size
  is set per-panel by `fitInstructionsPanels()` in `candidate.ts`: a binary
  search on px that shrinks each `.candidate-instructions` block to the
  largest size where `scrollHeight/Width <= clientHeight/Width` — i.e. it
  measures *actual* overflow in both dimensions, which is what the reverted
  `cqw` attempt couldn't do (that scaled to width only, so a long block on a
  wide window still ran off vertically). `.candidate-instructions` is
  `max-*: 100%; overflow: hidden` with `em`-based spacing; the CSS
  `font-size: 2rem` is only a no-JS fallback. Re-fits on a debounced window
  `resize` (screen swap / window move). Still no scrolling — the text
  shrinks instead. `#internet-status` gained a white ring so it stays
  visible over a full-bleed image.
  **Training-run export (added 2026-09-04)**: a second button, **"Training
  run"**, next to "Export" on published Practice versions
  (`StorylineVersionsPage`). It calls `exportStorylinePractice(test,
  version, theme, liveItems, { trainingRun: true })`, which writes a
  `flags.json` `{ trainingRun: true }` into the zip (same "absent file =
  today's default" pattern as `theme.json`/`ungated`; a normal Practice
  export ships none and `practice.ts` treats that as `trainingRun: false`)
  and names it `…-training.zip`. `player-src/shared/dataSource.ts`'s
  `loadFlags()` return type gained `trainingRun?: boolean`. In
  `practice.ts`, `trainingRun` mode dresses the sample player up to feel
  like a real Live sitting, for two uses: familiarising interlocutors with
  the new tool, and running it with real candidates for sample gathering.
  It (a) keeps the `test_data_confirm` / `admin_checklist` slides
  (`SKIPPED_KINDS` becomes empty) and renders the real Accept/Reject
  controls instead of `renderIntro()`; (b) **hard-gates** the Confirm Test
  Data agree-checkbox and the room-setup checklist (ported `renderChecklist`
  / `renderTestDataConfirm` / `findVolumeCheckUrl` / `testDataComplete` from
  `examiner.ts`, minus the `track()` calls); (c) **soft-gates** audio slides
  — `audioGateBlocks()` disables Next until every clip on an `audio_response`
  / `audio_set` slide has played to completion once, with a working
  `.audio-skip` "Skip without playing every recording" button that logs
  `audio_gate_skipped` and arms `skipArmed` for that slide; (d) bakes
  `TRAINING_FIELDS` (`SALLY SMITH` / `Lenguax Centre` / `SAMPLE 001` /
  `SAMPLE INTERLOCUTOR`) into the `{Candidate Name}` / `{Centre Name}` /
  `{Test Number}` / `{Examiner Name}` / `{Date}` script tokens via
  `applyTrainingFields()`; (e) opens the Event Log `<details>` by default
  and sharpens its `<summary>`. All of it is behind `if (trainingRun)`, so a
  plain Practice export is byte-for-byte unchanged. `createAudioControls()`
  gained an `onComplete` callback (threaded through `renderTextAndAudio` as
  `onClipDone → updateNavState`) so a finishing clip re-evaluates the gate;
  the old inline `nextBtn.disabled = mediaGateBlocks(item)` in
  `renderCurrentSlide()` is now a proper `updateNavState()`.
  `HOW-TO-PUBLISH.txt` gains a training-run paragraph.
  **Per-phase duration (added 2026-09-04)**: both players log how long each
  phase of a sitting took — Pre-test / Introduction / Part 1–4 / Closing,
  keyed by `phaseLabelFor(item)` — on the way out of that phase.
  `examiner.ts` also emits it as a `phase_duration` **telemetry** event
  (`{ phase, seconds }` → `storyline_events`, no email rule, so it's stored
  metadata only); `PLAYER_BUILD` bumped to `2026-09-04`. `practice.ts` logs
  it to the event-log panel only (always — not gated on `trainingRun`).
  Navigating back re-enters an earlier phase and flushes the one just left,
  so a back-and-forth yields a few short segments; the `seconds > 0` guard
  drops the trivial ones.
  **New `StorylinePart.retired` flag (added 2026-09-04)**: found via a real
  incident — an admin duplicated an archived, `isBackup`-flagged Part 1 to
  refresh a Practice version's sample content, published the copy, and it
  never appeared in `StorylineVersionEditorPage`'s Part picker. Root cause:
  `isBackup` means "reserved exclusively for Backup-type Versions," not
  "sourced from old backup content" — the admin's mental model was the
  latter, but the flag enforces the former, unconditionally, for every
  non-Backup Version. `retired` is the missing third category: old content
  no longer used for a real Live exam or kept in the Backup rotation, but
  fine to reuse for Practice/sample/training material. Treated as mutually
  exclusive with `isBackup` (`StorylinePartsPage`'s toggle handlers clear
  the other flag when either is set); eligible ONLY in `versionType:
  'practice'` Versions in `StorylineVersionEditorPage`'s picker (Live and
  Backup both exclude it, same as they'd exclude `isBackup` content
  outside a Backup Version). `StorylinePartsPage` gained a matching "Mark
  as retired" row action, a "retired" badge in what was the "Backup"
  column (renamed "Category"), and the old two-way backup filter widened
  to a four-way category filter (`all`/`normal`/`backup`/`retired`, URL
  param renamed `backup` → `category`). **Also wired into the future**:
  `getStorylineSyncData` (`functions/index.js`) computed `active: p.active
  !== false && !p.isBackup` for the not-yet-built dynamic Part-pooling
  sync — this now also excludes `!p.retired`, so whenever real automatic
  Part selection is built (Phase E), it can't hand a real candidate
  retired content, the same way it already couldn't hand out backup
  content. A diagnostic UI was added to `StorylineVersionEditorPage` mid-
  investigation (per-Part "N of M records eligible" + an expandable "why
  the rest aren't" reasons list) to find this, then removed once the root
  cause was confirmed — the page's earlier loading-state/error-banner+
  Retry fix (same session, for a suspected-but-ultimately-unrelated flaky
  Firestore read) was kept, since that's a real standing improvement.
- **"Flight Strip" sample-tests landing page** (built 2026-08-06,
  `buildHomeTemplate()`/`HOME_SHELL_HEAD`/`HOME_SHELL_FOOT`/
  `HOME_LOGO_BASE64` in `exportStoryline.ts`, standalone starter copy at
  `sample-site/index.html`): the hand-maintained landing page bundled into
  every Practice export as `home.html` — deliberately *not* auto-generated
  from Firestore, since this folder can contain whatever tests an admin
  chooses to publish here in whatever order they want. Add one
  `<li><a href="./folder/story.html">Name</a></li>` line per sample test by
  hand (the arrow after it is CSS-generated, `.strip-board a::after`, never
  typed) — same one-line-per-test workflow the old system's `home.html`
  had. Styled as an ATC flight-progress-strip board (colored tab per entry,
  shifts to amber on hover) since most candidates are pilots/ATCOs; the
  Lenguax mark is embedded as base64 so the page stays one self-contained
  file with nothing else to lose when copied around by hand. `HOME_SHELL_
  HEAD`/`FOOT` are shared between the one generated `<li>` line and
  `sample-site/index.html` so they can't visually drift apart — if the CSS/
  shell ever changes, regenerate `sample-site/index.html` from a fresh
  export's `home.html` rather than hand-editing its shell.
- **Sample Collection page** (built 2026-08-18, `SampleCollectionPage.tsx`,
  route `/sample-collection`, nav entry in `AppShell.tsx`, roles `admin`/
  `senior_rater`/`trainee`): an in-app quick-link list to whatever's
  published at `lenguax.com/sample/`, for trying a sample test without
  leaving RaterSystem. `SAMPLE_TESTS` is a hand-maintained array of
  `{label, folder}` — deliberately not derived from Firestore, same
  reasoning as `sample-site/index.html`: this reflects whatever's actually
  been uploaded to that folder, not what's merely marked Practice in
  Firestore. Keep the two lists (this one and `sample-site/index.html`) in
  sync by hand when a folder's added/renamed/removed.
  **Training-run group (added 2026-09-04)**: `SAMPLE_TESTS` entries gained a
  `kind: 'practice' | 'training'` tag, and the page renders two separate
  groups (`SampleGroup`) — Practice samples (unchanged) and Training runs
  (new, only shown when non-empty). First entry: `{label: 'Airline', folder:
  'Airline-Training', kind: 'training'}` → `lenguax.com/sample/Airline-Training/
  story.html`, matching the folder the "Export training run" button's zip
  (see above) is meant to be uploaded to. `docs/manual/sample-collection.md`
  was also rewritten — its old text described an unrelated "browse graded
  recordings" page that doesn't match what `SampleCollectionPage.tsx` has
  ever actually done (a leftover from the manual's first-draft pass, per
  README's 2026-08-29 entry above).
  **Interlocutor sample-collection feedback (2026-09-15)**: three fixes from
  real-candidate sample collection using a plain (non-training) Practice
  export. (a) `admin_checklist` (the Test Room Setup slide — screen-check
  and volume-check buttons, see `renderChecklist()`) was in `SKIPPED_KINDS`
  alongside `test_data_confirm`, so a plain Practice/Sample Collection run
  never got the pre-test room/audio check that Live and a training run
  always had; `SKIPPED_KINDS` in `practice.ts` now only skips
  `test_data_confirm` (booking-only), so the checklist renders (un-gated,
  same as the rest of a plain Practice run — Next isn't blocked on ticking
  it, unlike a training run). (b) `createAudioControls()` (`practice.ts` and
  `examiner.ts`) only ever appended `.audio-ticks` to the DOM for a clip
  with `slotSpec.maxPlays` — so free-replay reference clips (Part 3 set
  `Introduction`/intro primer, Volume check, Part 3 Example) showed no
  played-confirmation at all, the actual complaint ("did I forget to play
  the Introduction clip?"). Both files now always append `ticksLabel`; a
  `maxPlays`-less clip's `sync()` sets it to `'✓'.repeat(Math.min(count,
  SOFT_TICK_CAP))` (`SOFT_TICK_CAP = 2`) — ticks accumulate same as a
  limited clip, but replaying past 2 doesn't add a third, and there's no
  count label/lock/`↻` override, since these clips still replay freely.
  (c) Candidate window text/pictures went from "too small" to "too big"
  across earlier passes (see the 2026-09-04/08 entries above) because
  `div.polaroid` ran edge-to-edge (`inset: 0`), so
  `fitImageFrames()`/`fitInstructionsPanels()` always fit content to the
  *entire* window. `player.css`: `div.polaroid` gained `inset: 3vmin` (from
  `0`) — a plain even margin on all four sides, same white as the page
  behind it — which shrinks the box the two fit functions measure against,
  landing content a bit smaller than the full-bleed version without
  reintroducing the earlier "too small" fixed-rem sizing. A same-day follow-
  up tried a gray page + white bordered/shadowed "card" (`body.candidate-
  view` → `#f5f5f5`, `div.polaroid` → `1px solid #ddd` border +
  `border-radius` + `box-shadow`) but that was reverted in favor of the
  plain white-on-white margin above — simpler, and the candidate window
  never needed the framed-card treatment the examiner console's `.slide-
  card` uses to stand apart from a differently-colored page.
  **Checklist volume-check audio not stopped on Next (2026-09-16)**: the Room
  Setup checklist's 🔊 button (`renderChecklist()`, both `practice.ts` and
  `examiner.ts`) played its clip via a bare `new Audio(url)` that was never
  stored anywhere — unlike every other clip, which goes through
  `createAudioControls()`'s single `activeAudio` and gets paused on every
  slide change (see `renderCurrentSlide()`/`endSession()`). On an ungated
  Practice/Sample Collection run in particular, clicking through slides
  while that clip was still playing left it running in the background with
  no way to stop it. Added a `checklistAudio` handle (paired with `?.pause()`
  before starting a new one, so repeat clicks don't overlap either) and
  paused it in the same two places `activeAudio` already gets paused in both
  files.
  **Part 3 script tweak (2026-09-16)**: "Do you have any questions?" moved
  from the start of Set 1's script (it used to sit ahead of "OK, I will now
  play Set 1.") to the Example slide's script, in `templateSeed.ts` — now
  positioned directly under the Example's audio player. The Example slide
  had no explicit `{audio}` token before (audio was appended after all text
  via the no-token fallback in `renderTextAndAudio()`); it now ends `...
  {audio}\nDo you have any questions?` so the prompt renders as its own
  segment after the player instead of before it. As with the earlier
  Part 2 script tweaks, this only updates the *seed* — it needs the
  equivalent hand-edit in the live Template Editor (StorylineTemplateEditorPage)
  to reach an already-published template; do NOT use "Load example script"
  to push it, since that overwrites every slide and would stomp any other
  live-only edits made since the template was first seeded.
  **`templateSeed.ts` fully resynced from live (2026-09-16)**: the user
  exported `template.json` (StorylineTemplateEditorPage's "Export
  template.json" button — a straight `{ slides: [...] }` dump of the saved
  live document) and it was used to rewrite every slide in `templateSeed.ts`
  verbatim, not just the Part 3 line above. Verified by extracting
  `buildSeedTemplateSlides()`'s actual runtime output (`node
  --experimental-strip-types`) and deep-diffing it against the export,
  ignoring only `id`/`order` and key ordering — confirmed an exact field-by-
  field match. Real drift found and fixed (not just wording/whitespace):
  `startsTestTimer` had moved live from "Invite candidate" to "Preamble" (one
  slide later than the seed had it) — a real behavioral difference, not a
  typo, so it was transcribed as-is rather than "corrected" back; "Part 2 —
  Section 2 recording"'s `candidateState` was `'Logo'` live vs `'Task2'` in
  the seed, also transcribed as-is. Otherwise mostly additive: a "speaking
  too quickly/fast" reminder sentence had been added to notes across ~10
  slides, several slides gained blank-line paragraph breaks the seed still
  lacked, "Take notes to explain **all** the details" gained a word, and the
  closing slide's button label changed from "CLOSE THIS TEST" to "**✓
  Finish**". This is a one-time snapshot, not an ongoing sync — see
  [[feedback-storyline-template-script-edits]]: it will drift again as the
  live template keeps being edited in the app, and the fix each time is the
  same (export template.json, diff, resync), not a standing mechanism.
- **Live text for `versionType === 'live'` exports** (built 2026-08-20, plan
  at `/home/paul/.claude/plans/deep-wibbling-flurry.md`): a new
  `getStorylineLiveContent` Cloud Function (`functions/index.js`) lets
  already-deployed Live exams pick up template/Part wording edits
  immediately, no re-Publish/re-Export/re-upload cycle. `exportStorylineVersion()`
  embeds `flags.json.liveContentId = version.id` only when
  `versionType === 'live'` (Backup gets no `liveContentId`, same export
  function otherwise; Practice never reaches this path at all). At boot,
  `player-src/examiner.ts` calls the new `loadLiveText()`/`applyLiveText()`
  pair in `dataSource.ts` — fetches fresh `{id, examinerText, notes}` per
  item from the function (bounded by a 4s timeout), then overwrites *only*
  those two fields on the bundled static items; everything else (`media`,
  `candidateInstructions`, `checklistItems`, `previewContent`, `timing`)
  always comes from the zip's `version.json`, so images/audio stay exactly
  as offline-resilient as before — any failure (no `liveContentId`, network
  error, timeout, non-200) collapses to `null` and the bundled text is used
  unchanged, silently, no error shown to the examiner. The function itself
  re-runs the same `resolveItems()` computation `handlePublish()` already
  does client-side, fresh on every request, against a third plain-JS port
  of `resolveItems()`/`deriveComboImages()` (`functions/resolveItems.js`/
  `functions/deriveComboImages.js` — a third leg of the existing
  two-copy-keep-in-sync convention, needed since `functions/` has no build
  step to share TS modules with `src/`/`player-src/`). Trust model: no
  secret (can't be safely embedded in a browser running at a random test
  centre, same constraint as `reportStorylineEvent`) — gated only by
  requiring the exact Version document ID plus a server-side check that
  `versionType === 'live'` and `status === 'published'`; every other
  rejection reason (draft, backup/practice, missing referenced doc)
  collapses to the same 404 so a probing request can't distinguish them.
  Response sets `Cache-Control: no-store` (a stale cached response would
  silently defeat the entire point of this feature). Live text is fetched
  once at boot only, not per-slide — an examiner already mid-exam in an
  open tab won't see a same-session update; it applies from the *next*
  candidate's boot onward. Since `storyline_template/current` is one shared
  doc across every Test type, a template edit takes effect on every
  currently-deployed Live Version built from it, globally, the moment it's
  saved — there's no staged/approval step between an admin's edit and a
  real candidate seeing it, which is the intended tradeoff, not an
  oversight.
- **Dynamic Part-pooling (Phase A, built 2026-08-01)**: groundwork for
  replacing whole-Version candidate assignment with true per-candidate Part
  pooling — see `/home/paul/.claude/plans/encapsulated-drifting-corbato.md`
  for the full design (kept for reference; only Phase A, Firestore schema +
  authoring UI, is built — the player runtime-composition redesign and all
  WP/MySQL-side selection/sync/backfill work described there are later
  phases, not started). `StorylinePart` gained `themeId` (Part 1/4 only —
  points at a new flat `storyline_themes` collection, one shared vocabulary
  for both, edited inline via `StorylinePartsPage`'s new Theme column) and
  `legacyCode` (unused until the legacy exposure backfill phase; set by hand
  per Part transcribed from old Storyline content). A new
  `storyline_theme_rules` collection holds forbidden Part-1-theme/Part-4-
  theme pairs — content must never combine across a pair in one candidate's
  session — managed on a new `StorylineThemeRulesPage`
  (`/test-versions/themes`, linked from the Test Types nav). This is a
  direct, functioning port of an old prototype's schema
  (`Storyline-Replacement/Dynamic-Interlocutor-Tool-main/
  manage_unmixable_themes.php`) that existed there but, per that repo's own
  `int_tool_test_versions` table, was never actually wired to any real
  selection logic — enforcement here is still a later (WP-side) phase, but
  the rule data itself is now real and admin-editable.
  **Fixed 2026-08-20**: `firestore.rules` never actually had a `match`
  block for `storyline_themes`/`storyline_theme_rules` at all (unlike
  every other `storyline_*` collection) — Firestore denies by default for
  any unmatched path, so every read/write on `StorylineThemeRulesPage` was
  silently failing (no error handling on that page surfaces a
  permission-denied rejection to the user, so "+ Add" appeared to just do
  nothing, and "No themes yet" was indistinguishable from "the read
  failed"). Added, matching the same `allow read, write: if isAdmin()`
  posture already used for every sibling `storyline_*` collection. `StorylineTest`
  gained its own `slotContent`/`status`/`items`/`publishedAt` — the
  successor to `StorylineVersion.slotContent` for whole-test
  (preamble/accept-reject/checklist/closing) slides, since dynamic pooling
  means there's no more one hand-built Version per candidate to hold a
  per-candidate copy of that content. Edited on a new
  `StorylineTestContentEditorPage` (`/test-versions/:testId/content`, linked
  as "Content" from the Test Types list), with the same draft/publish/
  immutability posture as a Part, reusing `resolveItems()`/
  `partCompleteness.ts`'s `missingPartContent()` (which now accepts
  `partNumber: undefined` to mean "whole-test slides," not just a specific
  Part number) — `previewParts`-driven slides intentionally resolve empty
  here, since which 4 Parts a candidate actually gets isn't known until
  WordPress assigns them at booking time; the not-yet-built exported player
  is what will re-derive that content client-side once it has the real 4
  Parts. `StorylineTest` also gained `wpTestId` (entered via the Test Types
  edit drawer) — the live `wp_teac_tests.id`/`Test_id` this Test corresponds
  to, required before it can be included in the (not yet built) WP sync.
  `StorylineVersion`/`exportStorylineVersion()`/`StorylineVersionEditorPage`
  are all untouched by this phase and keep serving the existing hand-built
  Practice/example-test path exactly as before.
- **Dynamic Part-pooling (Phase B, built 2026-08-01)**: the player
  runtime-composition redesign. Instead of one hand-picked Version exported
  as one zip, four new functions in `exportStoryline.ts` export reusable
  fragments independently — `exportPlayerShell()` (shell + `theme.json`,
  uploaded once, re-run only when the shell code changes),
  `exportStorylineTemplate()` (`template.json`, just `{slides}`, no media),
  `exportStorylineTest()` (`test.json` — `{name, variables, slotContent}`,
  **raw** slot content, not pre-resolved — see below — plus that Test's own
  bundled media), and `exportStorylinePart()` (`part.json` — `{slotContent}`
  + bundled media, the main workhorse, run once per Part publish). All four
  are wired to "Export" buttons: on `StorylineTemplateEditorPage` (two
  buttons, disabled while there are unsaved edits so a stale export can't
  silently ship), on `StorylinePartsPage` (per published Part), and on the
  new `StorylineTestContentEditorPage` (per published Test). Media bundling
  reuses the exact `bundleMedia()` dedup pattern (promise-cached by URL, not
  resolved filename) via a new shared `createLocalMediaResolver()` factory
  — `bundleSlotContentMedia()` is the raw-slotContent counterpart used by
  the two new per-Test/per-Part exporters, since they ship unresolved
  content instead of a resolved `StorylineItem[]`. Net effect vs. the old
  model: a Part's media now downloads/bundles exactly once, ever, instead
  of once per Version that ever referenced it.

  **Player side**: `player-src/shared/resolveItems.ts` and
  `deriveComboImages.ts` are new, deliberately-duplicated ports of the
  admin app's same-named files (same precedent as `player-src/shared/
  types.ts` already duplicating `StorylineItem` — player-src stays a fully
  self-contained TS project). `player-src/shared/types.ts` gained the raw
  (unresolved) shapes needed to call it — `TemplateSlide`,
  `StorylineSlotContent`, `StorylinePartFragment` (just `{slotContent}` —
  lighter than the admin app's full authoring `StorylinePart`, the player
  has no use for id/label/status/theme), `StorylineTestFragment`. A real
  simplification made during the build, worth knowing if you're comparing
  against the original design doc: `test.json` ships **raw** `slotContent`
  rather than a pre-resolved `StorylineItem[]` snapshot — the original plan
  was to ship the Test's whole-test content pre-resolved and separately
  re-derive just the `previewParts` slides client-side once real Parts were
  known. Simpler in practice: since the player needs `template.json` raw
  regardless (for slide ordering/combo-image scoping), it just runs
  `resolveItems()` **once**, client-side, over everything together
  (`template.slides` + `test.variables` + `test.slotContent` + the 4 fetched
  Part fragments) — identical in shape to what `StorylineVersionEditorPage`'s
  admin Preview already does, no separate partial-resolve/merge step to get
  subtly wrong. `player-src/shared/session.ts`'s `getParams()` gained
  `testId`/`p1`-`p4` — a dynamic launch URL looks like
  `examiner.php?testId=…&p1=…&p2=…&p3=…&p4=…&id=…&tc=…&in=…&cn=…&check=…`,
  same `id`/`tc`/`in`/`cn`/`check` as the legacy path. `isDynamic` requires
  all 4 part IDs present, not just `testId` — a partially-specified URL
  falls back to the legacy `version.json` fetch rather than trying to
  resolve with missing Parts. `dataSource.ts`'s `loadItems()` branches on
  three modes now: preview (localStorage, unchanged), dynamic
  (`loadDynamicItems()` — fetches `template.json` + `tests/<testId>/
  test.json` + the 4 `parts/<n>/<id>/part.json` in parallel, then calls the
  ported `resolveItems()`), and legacy (single `version.json` fetch,
  unchanged) — the legacy path is untouched, so every already-deployed
  Version zip keeps working exactly as before. `loadTheme()` didn't need to
  change — `theme.json` is fetched from the same relative location either
  way, just exported once via `exportPlayerShell()` for dynamic launches
  instead of per-zip.

  **Verification performed**: `tsc -b`, `npx tsc -p player-src/tsconfig.json
  --noEmit`, and `npm run build` (both the player and main builds) all
  clean. The ported `resolveItems()` was exercised directly (not just
  type-checked) against fabricated fixtures covering variable substitution,
  `{topic}`/`{questions}` splicing, `previewParts` cross-part compilation,
  and per-scope combo-image derivation — all passed. **Not verified**: a
  real browser run of the new export buttons or a real dynamic-launch URL
  end to end — no admin login credentials were available in that session.
  Worth doing before relying on this in production: log in as admin, click
  each new Export button once for real, and hand-construct a dynamic launch
  URL against the exported fragments to confirm the full composed player
  renders correctly.
- **Dynamic Part-pooling (Phase C, built 2026-08-01)**: WP/MySQL schema +
  sync, in the *sibling* `Storyline-Replacement/TEAC-Plugin-master` repo
  (not this one — that's the live WordPress plugin's source, checked out
  locally at `/home/paul/Programs/Storyline-Replacement/`), plus one new
  Cloud Function here. `getStorylineSyncData` (`functions/index.js`,
  secret-gated via a new `STORYLINE_SYNC_SECRET`, same pattern as
  `enrollmentWebhook`) reads published `storyline_parts` + all
  `storyline_themes`/`storyline_theme_rules` + `storyline_tests` (for
  `wpTestId`), and — the one piece of real logic in it — resolves each
  Part's `testTypes` (role-type *labels*) into concrete `wpTestId`s
  server-side, so WordPress never needs to understand Firestore's
  label-matching; a Part with no `testTypes` (eligible for every type, the
  established convention) expands against every synced Test. New,
  entirely additive tables on the WP side (`wp_teac_storyline_parts`,
  `_part_test_types`, `_themes`, `_theme_rules`, `_part_exposure` — exact
  schema in the plan doc §3) live in a new, deliberately self-contained
  `TEAC-Plugin-master/includes/class-teac-storyline-sync.php` — created via
  `dbDelta` (not woven into `class-teac-centres-activator.php`'s existing
  68-step sequential migration, to keep this reviewable/deployable
  independently of that file). WordPress **polls** the Cloud Function
  (`wp_cron`, every 5 minutes, plus a manual "Sync now" button on a new
  standalone `Storyline Sync` admin page) rather than the reverse — no
  mysql driver or outbound-DB precedent exists in this codebase, and the
  droplet is self-hosted, not a managed Cloud SQL instance reachable via a
  proxy, so pushing outward would mean exposing MySQL's port or building a
  tunnel that doesn't exist today. Sync is a full reconciliation, not just
  upsert — rows whose `firestore_id` no longer appears in a sync are
  deleted, so an unpublished/deleted Part or removed theme rule actually
  disappears from WP too. **Wiring**: `class-teac-centres.php` (the
  plugin's main loader) gained one `require_once` + one `TEAC_Storyline_
  Sync::init()` call, following the exact pattern its other classes already
  use — nothing about the *existing* booking/version-selection code paths
  was touched.
- **Dynamic Part-pooling (Phase D, built 2026-08-01)**: the legacy exposure
  backfill tool — also in the sibling WP plugin repo, `TEAC-Plugin-master/
  includes/class-teac-storyline-backfill-cli.php`, a WP-CLI-only command
  (`wp teac-storyline backfill-legacy-exposure`, self-guarded on
  `defined('WP_CLI')` so it has zero effect on normal page loads). `Storyline
  Part.legacyCode` (Phase A) now has a real editor — a "Legacy code" action
  on `StorylinePartsPage`, same `window.prompt` pattern as Rename — and
  syncs down via Phase C's `getStorylineSyncData`. The real spreadsheet
  (`Storyline-Replacement/Spec Updates/TEAC_Test_Versions.xlsx`) was opened
  and machine-parsed directly (not just referenced) to build `TEAC-Plugin-
  master/includes/storyline-legacy-version-codes.json` — 103 real, verified
  Version-Name → 4-part-code mappings from the "Complete Tests" tab (3 rows
  legitimately skipped: `ADP 004`–`006` are literal "no new version" gaps
  in the pool). This confirmed the spec's original illustrative decomposition
  example (`Airline_001` → `001_1..4`) was a simplification — real per-part
  codes are differently shaped per part type (e.g. `001-A-1-001` / `W001` /
  `A-3-001` / `A-4-001`), so the backfill is a **lookup** against this JSON,
  not a parsing algorithm. Also confirmed directly against the sheet:
  `Approach 007`'s Part 1 code really is missing its dash (`037F-1-007`),
  and `Airline 008`/`009` really do share one internal tracking hash
  (harmless — spreadsheet-internal, not a DB key). The CLI command's join
  chain: historical `wp_teac_booking_checks.TestVersion` → `wp_teac_
  test_versions.TestUrl` → (regex, `--url-pattern`-overridable) a
  `RoleType-NNN`-shaped folder segment → (dash→space) a Version Name →
  the JSON lookup's 4 codes → `wp_teac_storyline_parts.legacy_code` → a
  local part id → one `wp_teac_storyline_part_exposure` row per resolved
  Part (`source='legacy_backfill'`, `UNIQUE(Booking_id, storyline_part_id)`
  makes re-runs after fixing a mapping issue safe via `INSERT IGNORE`).
  **Defaults to a dry-run** that reports match-rate stats and sample
  failures at every stage — nothing is written without an explicit
  `--commit`. **The genuinely unverified step, called out explicitly in the
  script's own docblock**: whether production `TestUrl` values actually
  contain that folder-segment shape — only the spreadsheet's separate
  *backup*-URL column was confirmed to have it (no droplet DB access was
  available to check production directly), which is exactly why the dry-run
  exists and `--url-pattern` is overridable rather than hardcoded. **Real
  verification performed**: the regex-extraction → dash/space-normalize →
  JSON-lookup logic was pulled out and exercised standalone (`php`, not
  just read) against the confirmed backup-URL shapes plus deliberately
  broken inputs (no match at all, matches but not in the lookup, partial
  legacy_code coverage correctly excluded rather than silently
  under-resolving) — all passed. **Not verified**: an actual run (dry or
  otherwise) against the real production database — do that, read the
  match-rate report, and adjust `--url-pattern` if needed before ever
  passing `--commit`.
- **Not built yet**: the real WordPress portal integration (Phase 2 "full
  replacement" — single fixed player URL, signed short-lived tokens instead
  of the current export's reused MD5 gate, Firestore-served content instead
  of a baked-in `version.json`; deliberately shelved until there's an actual
  decision to retire the WordPress-side portal, since the export-based path
  above already meets the urgent need without it); Phase E of the dynamic
  Part-pooling work above — the actual selection function
  (`assign_storyline_parts_for_booking()`) and the live cutover of the 5
  existing whole-Version-picking call sites in the WP plugin (plan doc §5,
  the only remaining phase that changes real candidate-facing behavior —
  deliberately not started without an explicit go-ahead); a real
  browser+login verification pass on Phase B's export buttons/dynamic-launch
  URL and a real database run of Phase D's backfill CLI (both "Not
  verified" call-outs above); and multiple named Script
  Templates (today `storyline_template` is a single fixed doc, `'current'`
  — hardcoded as that literal string in six different files — implicitly
  shared by every Test; no test type has needed a structurally different
  template yet). **Confirmed 2026-07-30: no real need yet, but there's a
  clear path when one shows up** — turn `storyline_template` into a real
  collection (same shape `storyline_parts`/`storyline_tests` already have)
  and give each `StorylineTest` a `templateId` reference instead of every
  page hardcoding `'current'`. This is also the prerequisite for a Part 5:
  `StorylinePartNumber` is a fixed `1|2|3|4` union (baked into 4 places —
  the type, two `PART_NUMBERS` constants, `resolveItems.ts`'s combo-image
  loop, and the template editor's Part-tag picker) plus the Parts Library's
  filter buttons — widening it only makes sense once per-Test template
  selection exists, otherwise every 4-Part test would be forced to carry
  an irrelevant 5th slot. Don't build either speculatively; when a real
  5-Part (or otherwise structurally different) test type actually comes
  up, do both together.
- **Telemetry** (broad event stream, built 2026-07-25 as narrow
  violation/completion reporting, widened to a full stream 2026-08-29):
  the exported player otherwise has zero backend connectivity
  (`dataSource.ts` only ever fetches its own `version.json`).
  `player-src/shared/telemetry.ts` is its one channel back — a plain fetch
  (no Firebase SDK, no auth: it runs in an examiner's browser at a random
  test centre with nowhere to hold a secret) to the unauthenticated
  `reportStorylineEvent` HTTPS Cloud Function. Design split: the *set of
  events the player emits* is baked into every exported zip and only
  changes on re-export, so the player over-emits — `track()` reports
  `session_start` / `slide_view` (every navigation) / `audio_play` /
  `audio_ended` (every play, with count + over-limit flag) /
  `audio_replay_limit` / `checklist_item_toggled` / `candidate_window_closed`
  / `connectivity_offline` / `connectivity_online` (with `downForSeconds`)
  / `test_accepted` / `test_rejected` / `test_finished` / `session_end`,
  each carrying a per-run `runId`, a `playerBuild` stamp, and the
  centre/test/examiner/candidate context. Events are buffered and flushed
  every 15s, on `visibilitychange`→hidden, and on `pagehide` (via
  `navigator.sendBeacon`); the URGENT set flushes immediately. *What is
  stored and what emails* is entirely server-side and changeable with no
  re-export: the function writes **every** event to `storyline_events`
  (kept indefinitely — exam-conduct audit data), then consults
  `STORYLINE_EMAIL_RULES` (event name → `['ops']` / `['ops','compliance']`;
  everything else store-only). Recipients come from `config/storyline`
  (separate from `config/canvas.notificationEmail`): **`notificationEmail`**
  = ops, **`complianceEmail`** = compliance. One email per recipient (so the
  two addresses never see each other, and one bad address can't block the
  other); either may be unset. The function also still accepts the **legacy
  single-event shape** (`{type:'violation'|'completed', subtype, …}`) from
  players exported before the batch endpoint — normalised to one event
  (`completed`→`test_finished`, `violation`→its subtype) and handled
  identically. Fire-and-forget throughout — a failed report never blocks or
  alters the test. Nothing is emitted in Preview, and the practice player
  (`practice.ts`) has no telemetry at all. **A "Finish" action** —
  Next becomes "✓ Finish" on the last slide (previously just
  permanently disabled once reached; wording matched to `practice.ts`'s own
  last-slide button, and to the last slide's Notes, 2026-09-04) — is what
  fires `test_finished`; both
  it and reject also call the *old* system's own already-working
  `assets/rejectTest.php`/`sendStats.php` (`player-src/shared/wpCallback.ts`,
  best-effort, relative fetch, `!isPreview`-only) so existing WordPress-side
  completion/rejection emails keep firing unchanged, alongside (not instead
  of) the Firestore record. That PHP field mapping is a known approximation
  (only each file's header was reviewed) — verify against a real deployment
  before relying on it as more than a best-effort duplicate.

## User manual (`ManualPage.tsx`, `/manual`, all roles)

Plain-language, in-app manual — one section per sidebar area. Content is
Markdown in `docs/manual/*.md` (editable in a PR, readable on GitHub);
`ManualPage` pulls it in with `import.meta.glob('/docs/manual/*.md', { query:
'?raw', eager: true })` and renders it with `react-markdown` + `remark-gfm`
(styled by `.manual-prose` in `index.css` — no Tailwind typography plugin).
The `SECTIONS` array in `ManualPage.tsx` is the sidebar order + per-section
role visibility (a trainee doesn't see the Certificates chapter); to add a
section, drop a `.md` file in the folder and add a row. Linked from the
sidebar as "User Manual".

## Notes

- `shadcn/ui` here uses the Base UI variant — always `render` prop, never `asChild`
- Firestore's `db`/`benchmarkDb` are created via `initializeFirestore(app, {
  ignoreUndefinedProperties: true })`, not the plain `getFirestore(app)` —
  editor components throughout the app follow a `set(field, value ||
  undefined)` convention for "omit this optional field when cleared,"
  which otherwise throws `Unsupported field value: undefined` on
  `setDoc`/`updateDoc` the moment a previously-set optional field gets
  cleared (first hit: unchecking a slide's "starts the timer" box in the
  Script Template). Keep using `db`/`benchmarkDb` from `lib/firebase.ts` —
  don't call `getFirestore(app)` directly elsewhere, it'd re-add the bug
  for that call site.
- SiteGround caches aggressively. `public/.htaccess` now sets `Cache-Control:
  no-cache, must-revalidate` on `index.html` (and every SPA route rewritten to it)
  and `immutable, max-age=1y` on the fingerprinted `/assets/*` — so a deploy is
  visible on the next load without a manual SuperCacher flush. Still hard-refresh
  (Ctrl+Shift+R) if in doubt.
- Build stamp: `__BUILD_TIME__` / `__BUILD_ID__` are injected by `vite.config.ts`
  (`git rev-parse --short HEAD`, falling back to `GITHUB_SHA`, then `dev`), declared
  in `src/vite-env.d.ts`. Shown as `YYYY-MM-DD HH:mm UTC · <short-sha>` under the
  branding on the login screen, as `build <short-sha>` in the authed sidebar footer
  (`AppShell.tsx`, full timestamp on hover), and logged to the console from
  `src/main.tsx`. Match the SHA against `git log` on `main` to confirm what's live.
- Canvas SSO requires Redis on the Canvas server and Firebase Functions with public (unauthenticated) access
- Old GRaterSystem source is at `/home/paul/Programs/GRaterSystem/` for reference
- **Reports page — senior-rater score export**: `ReportsPage.tsx`'s "Export senior scores" button (next to the score comparison table, disabled when there are none) downloads a CSV of the `srScoresByTest` data already computed for the selected rater/session — one row per senior rater (`role === 'senior_rater'` or `'admin'`) per candidate, with all 6 ICAO dims + overall. Same manual CSV/Blob/anchor pattern as `StandardizationResultsPage.tsx`'s `exportCsv()`, no new dependency.
- **Reports page — `autoPara()` anchored to senior-rater consensus**: candidate commentary now compares each candidate's overall score against `srScoresByTest`'s senior-rater (+ admin) mean, not `allMeans.overall` (all raters, mostly trainees — a less reliable benchmark). Notable gaps (≥0.8) get a one-line per-criterion breakdown naming whichever ICAO dimension diverges most from senior consensus, using `CandidateStat`'s new `srScores`/`srAvgOverall`/`srDelta` fields. Falls back to the full-population comparison with an explicit caveat if no senior rater has scored that candidate yet. Each candidate box has a "Hand-wave" checkbox (`handWave` state) that suppresses the criterion breakdown for that candidate without changing the banding language — a per-case override for "let this one through without drama" rather than a global threshold change. The roll-up "Overall, your scores..." sentence uses the same senior-anchored delta.
- **`parseFacets.ts` now captures Discrimination and PtMea/PtExp** per rater (`RaschRater.discrimination`/`ptMea`/`ptExp`), read from Table 7.2.1's columns that were previously parsed-but-dropped (Outfit MnSq/ZStd were already captured but never surfaced in the UI). `ReportsPage.tsx`'s Rasch section (when `raschData` is available) displays Outfit/Discrimination/PtMea-PtExp with threshold-based ✓/✗ indicators — informational only, they don't yet feed into `autoPara()` or the outcome recommendation. Thresholds (Outfit 0.7–1.3 reusing the existing Infit band, Discrimination ≥0.5, PtMea-vs-PtExp gap <0.15) are a starting convention in the code comment, not settled house policy. Old `rasch_runs` Firestore docs imported before this change won't have these three fields — the UI guards with `!= null`/`isNaN` checks rather than assuming they exist.
- **Import Rasch Results moved into the Reports page**: the standalone `/admin/import-rasch` page (`ImportRaschPage.tsx`) is gone — its paste/parse/save flow is now a collapsible panel at the top of `ReportsPage.tsx` (`importOpen` state), so a trainer can import the run they're currently working from without navigating away from the rater they're drafting for. On save, it calls `queryClient.invalidateQueries({ queryKey: ['rasch_runs', 'latest'] })` so the newly-imported run becomes the active one immediately, no reload needed. Removed from the Admin tools grid (`AdminPage.tsx`) and its route (`App.tsx`) accordingly. The panel also lists the parsed criteria names/logits so a garbled Table 6.0 parse (wrong column count, wrapped-line artifacts) is visible before it's trusted for anything.
- **Two Reports page bugs fixed**: `changeRater()` wasn't clearing `measure`/`infit` state, so switching raters within a session could leave a previous rater's (or a manually-typed) value in place and silently block the auto-fill effect, which only writes into an empty field. `raschData`'s lookup also only ever matched on the `people` doc's stored `raterNumber`, ignoring the editable "Rater number" field in the same form — a missing/wrong stored number meant no auto-fill and no way to fix it from the UI. Both fixed: `changeRater` now resets measure/infit, and the lookup falls back to the typed Rater number field when the person's stored one is absent.
- **Refresher-course link toggle**: a checkbox next to the Event/Rater selectors (`isRefresher` state, resets per session) switches the feedback-request link in the generated email between the initial course page and `.../online-aviation-english-rater-refresher-course/`.
- **Stats glossary**: a collapsible "What do these stats mean?" panel at the bottom of `ReportsPage.tsx` (`glossaryOpen` state) explains Measure/S.E./Infit/Outfit/Discrimination/PtMea-PtExp/Reliability/RMSE in plain language, matching the actual thresholds coded elsewhere on the page (0.7–1.3 bands, Discrimination ≥0.5, correlation gap <0.15) rather than generic textbook numbers. Goes into real depth on Discrimination and PtMea/PtExp specifically, since neither has a crisp symmetric "in-band" convention the way Infit/Outfit MnSq does — the sign (negative vs. positive) matters more than the exact cutoff for both. Ends with a "common combinations" section (severity/leniency, central tendency, randomness, reversal, overfit/rigid) mapping stat patterns to what they typically mean for feedback, since high Discrimination mechanically pairs with low Infit/Outfit (one underlying pattern, not two separate flags) and that's easy to misread as two unrelated problems.

- **Table 6.0 footer no longer parsed as criteria**: `parseTable6()` only stopped at the `+----` closing border, so Facets' footer separator (`|-----+-----`) and repeated header (`|Measr| * = 1 |-rater |-criteria |Scale|`) were read as data rows — producing 8 "criteria" (the extra two being a dash run and `-criteria`, both drawn on the Wright map at the bottom logit) and a spurious candidate star from the `* = 1` legend. It now stops at either footer line and filters dash-only/`criteria` names.
- **Returning raters with a new rater number**: a returning rater gets a new number per rating event (e.g. 235 → 412), but `raschData` preferred the `people` doc's stored `raterNumber` over the editable Rater number field, so stats always came from the old number. The field now drives the lookup (it's still prefilled from the stored number), measure/infit re-fill whenever the looked-up rater changes, and the Wright map label/PNG filename use the looked-up number. Ticking "Returning rater" prefills Previous rater number with the stored number when it differs from the field, and Previous measure auto-fills from the same Rasch run when that number is in it. The `people` doc's stored number is left untouched.
- **Wright map redesign** (`WrightMap.tsx`): now a proper facet map on one logit ruler — candidate histogram, a histogram of *every* rater in the run (¼-logit bins) with the selected rater's bin, marker and ±1 S.E. bar in red plus "stricter than N%", the average-rater line, criteria at their exact measures with de-overlapped labels, and an ICAO level column. A returning rater's previous number/measure (from the Repeater fields) shows as a hollow marker. Axis range is derived from the data. `parseFacets.ts` now also reads Table 7.1.1 (exact candidate measures → `candidateMeasures`), Table 7.3.1 (exact criteria measures, replacing Table 6.0's whole-logit rows) and Table 8.1's "Expectation: Measure at -0.5" column (`scaleBoundaries` — the real ICAO level boundaries, i.e. the "---" marks in Table 6.0's Scale column, replacing the old hard-coded bands). `parseTable7()` takes a facet name and stops at the next table. Older `rasch_runs` docs without the new fields fall back to `candidateDensity` and the old approximate bands — re-import to get the full map. PNG download sizes from the SVG's viewBox.
- **Facets-ready Rasch export** (`ScoresPage.tsx`): "Export Rasch CSV" now writes comma-separated data with every non-data line (notes, rater key, `;candidate` header) prefixed `;` so Facets skips them — no hand-editing before a run. Rater key lines are `; number,name,note` (opens as columns in Excel); returnees are cross-referenced both ways ("now Rater 412 in this event" / "previously Rater 235"). File name is sanitised for the spec's `data=` line. New "Facets spec" button downloads `lenguax rating.txt` with candidate/rater ranges taken from the export's max numbers, so new elements aren't silently dropped (Table 2's "Responses not matched to any model are ignored").
- **In-house Rasch analysis (no Facets needed)**: `src/lib/rasch/mfrm.ts` is a many-facet Rasch (rating scale) JMLE estimator replicating Facets' `Model = ?,?,?,R6` with our spec's settings (candidates positive + non-centred, raters/criteria centred, thresholds sum to 0, Xtreme 0.3). It produces everything Tables 7.x.1 and 8.1 report: measure, model S.E., total/count/observed/fair(M) average, infit/outfit MnSq + Wilson-Hilferty ZStd (capped ±9), estimated discrimination (one Newton step on a slope over η − F_k), PtMea/PtExp, separation/reliability/RMSE, Andrich thresholds + S.E., expectation landmarks. Validated against a real Facets 4.5 run (2026-09-25, 17,226 ratings): all measures within 0.009 logits, S.E./fit MnSq/fair avg/PtMea/discrimination within ±0.006, reliability/separation identical to 2dp; ZStd within ~0.1 (Facets truncates to 1dp). Runs in ~0.5 s in the browser. `src/lib/rasch/raschData.ts` holds the data builder shared with the Scores page Facets export (same rater numbering — permanent numbers for history, temp numbers for the chosen event, returnees get both), and `runAnalysis.ts` adapts the result to the `RaschRun` shape. Reports page's panel is now "Rasch analysis" with two modes: **Run analysis** (choose event → run → "Save as active run") or **Import from Facets** (the old paste flow, kept as a fallback/cross-check). `rasch_runs` docs gain `source: 'in-house' | 'facets'` (+ `event` for in-house). Score rows whose historical rater has no permanent number are skipped with a warning (use "Assign numbers" on Scores).
- **Statistics page rebuilt around the Rasch engine** (tabs; runs in a web worker, `src/lib/rasch/rasch.worker.ts` + `useRaschJob.ts`). Replaces the old raw-average "Rater summary" and "Returnee mean scores" tables, which were confounded by which tests each rater happened to get.
  - **Overview** — the existing distribution / dimension means / agreement.
  - **Raters** — Rasch strictness ± S.E., infit/outfit, discrimination and flags (Strict/Lenient beyond ±1, Inconsistent fit > 1.3, Very uniform, Low discrimination/Reversed?, Criterion habit) for the selected event's raters, flagged only, senior raters, or everyone. Expand a row for its **criterion habits** (rater × criterion bias, Facets Tables 13–14 equivalent: `estimateBias()` in `mfrm.ts`; only shown when |t| ≥ 2 **and** ≥ 0.5 of a level per rating, because with ~4 tests per rater most nominally significant biases are noise) and **unexpected scores** (|standardised residual| ≥ 3 — reproduces Facets Table 4.1 exactly: same 80 observations on the validation run).
  - **Tests** — every recording calibrated: ICAO level an average rater would award (overall = lowest criterion's fair score, rounded), per-criterion fair scores, measure ± S.E., fit ("Raters disagree" > 1.3 → review for ambiguity/audio), "Borderline level" (deciding criterion within 0.15 of x.5), "Few ratings". **Save calibration to Test Bank** writes `calibratedLevel/Measure/SE/FairAvg/Infit/Outfit/Raters/At` onto matching rater-course `test_bank` docs (by `testId`); Test Bank shows a "Level" column with a ⚠ when raters disagree. The same save also sets **`canonicalDifficulty`** (were all null since the migration, so difficulty tiering had been inactive) to a **rating-difficulty** score — how hard the recording is to rate correctly: closeness of the deciding criterion's fair score to a level boundary (x.5) plus rater disagreement (max infit/outfit), each standardised across tests, summed, re-standardised (`TestStat.ratingDifficulty` in `analysis.ts`) — and **`canonicalSE`** to the test's Rasch S.E. (so the anchor is a well-established recording). Tests with < 10 raters get `null` for both (stay in the "uncalibrated" tier and keep getting exposure). Auto-assign and `requestSelfAssignment` only use the sort order (thirds), so no function redeploy was needed; `DiffBadge` thresholds changed to ±0.43 (≈ thirds of a standardised score).
  - **Scale & criteria** — criterion difficulty/fit and Table 8.1-style category usage (counts, Andrich thresholds, ordering check, level start points).
  - **Returning raters** — drift analysis: one element per (person, event) in a single run (`buildDriftInput`/`analyzeDrift`) so each certification is on the same scale; flags changes > 2 combined S.E.
  - **Standardization** — same Raters/Tests panels over `standardization_scores` (examiners numbered by name; `simpleAnalysisInput`), once ≥ 2 examiners × ≥ 2 tests exist.
- **Reports page**: in-house runs now also save `unexpected` and `tendencies` on the `rasch_runs` doc (`src/lib/rasch/analysis.ts` is the shared analysis layer; `runAnalysis.ts` removed). Below the rater's stats: their criterion habits (with a "Mention in email" checkbox that adds a sentence after the overall line) and their unexpected individual scores, labelled by the email's Candidate A/B/C. Not shown for Facets-imported runs.
- **Rasch anchors and baseline** (Statistics → **Anchors** tab, `AnchorsPanel.tsx`) — keeps the scale fixed over time so drift across the whole rater population becomes visible (unanchored runs re-centre raters on each run's average, which hides it). Workflow:
  1. **Shortlist** — suggested anchor candidates: ≥ 50 raters, S.E. ≤ 0.10, infit/outfit 0.8–1.2, not "hard to rate", deciding criterion not within 0.15 of a level boundary; warns about levels with no suggestion (currently no Level 2 recordings exist).
  2. **Panel event** — creates a `sessions` doc of type `calibration` and one `assignments` doc per chosen senior rater/admin with the shortlisted tests; panellists score blind in the normal Scoring page (they have no access to Test Bank/Statistics).
  3. **Panel review** — per recording: each panellist's scores, panel median (ties highlighted), the Rasch per-criterion fair scores + calibrated level, and status (agrees / panel split (overall or any criterion range ≥ 2) / differs from calibration (median overall ≠ level or any criterion > 0.5 from fair)). Agreed benchmark scores (prefilled from the median) and a "Use as an anchor" tick are saved to `test_bank.benchmark` (`{6 criteria, overall = min, eventName, panel, agreedAt}`) and `test_bank.anchor`.
  4. **Freeze baseline** — needs ≥ 4 confirmed anchors and "All sessions" (published scores only). Saves anchors' measures + criteria difficulties + Andrich thresholds to `config/raschBaseline` (`RaschBaseline` in `analysis.ts`); a replaced baseline is archived as `config/raschBaseline-<timestamp>`. Re-freezing while a baseline is active continues the same scale (the run is already anchored). No Firestore rules changes were needed (`config` and `test_bank` are admin-writable).
  - Once a baseline exists, **every in-house run is anchored to it** (Statistics tabs incl. Returning raters, and Reports' Run analysis): `estimateMfrm()` takes `anchors`/`anchorThresholds` options, anchored elements aren't re-estimated, raters float (no centring). Each anchor's **displacement** (one Newton step, as Facets reports it) is shown on the Anchors tab; > 0.5 logits = drifted (leaked, audio changed…) → "Retire" unticks `anchor` so the next freeze leaves it out. The status line on every tab says "anchored to <baseline>" and warns if an anchor has drifted. `rasch_runs` docs record `baselineName`. Verified: freezing and re-running on the same data reproduces raters within 0.01 with ~0 displacement; a deliberately shifted anchor shows −0.66 displacement while others stay < 0.13; a simulated lenient cohort no longer drags existing raters' measures.

- **Certificates from the Reports page**: once a rater and event are selected and the outcome isn't "Not yet", `ReportsPage.tsx` shows a Certificate panel (`features/reports/CertificatePanel.tsx`) under the Outcome radios — type (follows the Refresher tick box until changed by hand; the Interlocutor variants have to be picked), name on certificate (prefilled from the rater), and course date(s) (typed, as on the Certificates page). The whole issue pipeline (PDF → SharePoint upload → anonymous share link → `certificates` doc → `certificateShareLinkLog`) moved out of `CertificatesPage.tsx` into `features/certificates/issueCertificate.ts` (`issueCertificate()`, plus `downloadCertificate()` and the `CertRecord` type) and is shared by both pages; it's a separate file from `certGen.ts` so the public ValidatePage doesn't bundle the MSAL/SharePoint code. The Microsoft connection state and bar are likewise shared (`lib/useMsConnection.ts`, `components/SharePointBar.tsx`; Official Forms still has its own copy). Certificates issued from Reports also store `raterId` (the scores' `raterId`) and `sessionName`, which `useRaterCertificates()` queries to list what the rater has already been issued (with copy buttons for the share and SharePoint links, as on the Certificates page) and to ask for a confirm before issuing a second one for the same event. The email draft is deliberately unchanged by issuing — it still says "The certificate will follow separately."; the links are copied from the panel by hand. Also fixed: a "Not yet" outcome no longer says the certificate will follow or congratulates the rater on passing.

- **Submission emails for every assignment**: `notifySelfServeSubmission` used to fire only for `source: 'self_serve'` assignments and only if `config/canvas.notificationEmail` was set — but nothing in the app could set that field, and Canvas Sync's settings save (`setDoc` without merge) deleted it every time the token or course list was saved. Now: the function covers any non-standardization assignment a rater confirms, both submission notifiers fall back to paul@lenguax.com when the field is blank, the Canvas Sync settings panel has a "Notification email" field, and its save merges instead of overwriting. Cloud Functions aren't deployed by the GitHub Action — `firebase deploy --only functions:notifySelfServeSubmission,functions:notifyStandardizationSubmission`.

- **Test Bank — who gave what**: clicking a test's Level (or the new "Scores" button on any row) opens `features/testBank/TestScoresSheet.tsx`, a side panel listing every `scores` doc for that `testDocId` — rater (senior raters/admins badged), event, the six criteria and overall — under a bar chart of the overall levels awarded and median rows for all raters and for senior raters. Cells a full level or more from the all-rater median are highlighted (blue higher, amber lower). It's the drill-down for the "⚠ disagree" marker; unpublished scores are listed too and labelled as such.

- **Self-serve link no longer hands out a second set**: `requestSelfAssignment`'s idempotency check only reused an assignment whose status wasn't `published`, so once a rater's first set was published, clicking the `/take-test` link again built them a brand-new 4-test assignment for the same section. It now reopens an assignment only while it's still in progress (not confirmed, not published); if the rater already has a confirmed or published one for that section it returns `{ completed: true, sessionName }` and creates nothing, and `CanvasCallbackPage.tsx` shows an "already submitted" card. (That also fixes a hang: a confirmed-but-unpublished assignment used to be returned to `ScoringPage`, whose list excludes confirmed assignments, leaving the rater on "Loading…" forever.) For a resit within the same section, create the assignment by hand on the Assignments page — the link then opens that one.

- **Self-serve resits**: an admin can give a rater who has already completed a self-serve set another one — "Issue another set" on that assignment's row in the Assignments page (shown for `source: 'self_serve'` assignments that are confirmed or published; untick "Hide published" to reach published ones). It calls the admin-only `issueSelfServeResit` Cloud Function, which reuses the link's own selection (`createSelfServeAssignment`, factored out of `requestSelfAssignment`) to build a new `self_serve` assignment in the same session with `notes: 'Resit'`. Tests the rater has scored or was previously assigned in that session are excluded; it refuses if they already have a set in progress or if fewer than 4 unseen tests remain. The rater's `/take-test` link then opens the new set.

- **Reports page — rater measurement table download**: next to the Wright map there's now a "Rater measurement table" block with a Download PNG button — the selected rater's row laid out like Facets' Table 7.2.1 (same columns and number formatting), followed by Mean / S.D. rows over every rater in the active run and the RMSE / separation / reliability line. Built as monospace text by `src/lib/rasch/table7.ts` (`buildTable7Text`, `downloadTextAsPng`) from the active `rasch_runs` doc, so it works for in-house runs that have no Facets output to screenshot; only the rater's own row is shown, labelled by rater number. With "Returning rater" ticked and the previous number present in the run, that previous row is included above the current one. `RaschRater` gained optional `totalScore`/`count`/`observedAvg`/`fairAvg` (saved by both in-house runs and Facets imports from now on) — runs saved earlier leave those four columns blank until the analysis is re-run and saved.

- **Reports page — rater number prefill uses the active run**: selecting a rater used to prefill "Rater number" from `people.raterNumber`, which for a returning rater is their old permanent number, not the temporary one this event's run gave them. `changeRater()` now looks the rater up by name in the active run's `raters` and takes the highest number found (event numbers are always allocated above every permanent one — `buildRaschData`), falling back to the stored number when the run has no row under that name (e.g. a Facets import labelled differently, or no run for this event yet). Ticking "Returning rater" still suggests the stored number as the previous one.

- **Feedback for rater (review of a previous set)**: on an assignment's View page (`AssignmentReviewPage.tsx`), rater-course assignments get a "Feedback for rater" panel (`RaterFeedbackPanel.tsx`). For each of the rater's scores (6 criteria + overall) it shows the reference and a suggested indicator — in line / a little harsh / a little lenient / much too harsh / much too lenient (under 0.75 band off, under 1.5, 1.5+; logic in `src/features/scoring/reviewFlags.ts`). Reference per criterion: the test's panel `benchmark` first; for overall, `calibratedLevel` next; otherwise the mean of senior_rater/admin scores on that test (3+ needed, the rater's own excluded); else no indicator. The admin adjusts any indicator (or sets "Don't show") and clicks **Release to rater**, which writes `assignment.review = { releasedAt, flags }` — the flags only, never the reference values, because the rater can read their own assignment doc. Update or Withdraw later from the same panel. The rater sees a "Review your previous set" card on My Assignments (`PreviousSetReview.tsx`): each candidate (anonymised A–D for trainees, same order as the player) with the recording, their own scores and the released indicators; read-only, no re-scoring. Typical use with a harsh first set: release feedback, send your email with comments, then "Issue another set".
- **Submitted sets stay viewable**: `/take-test` after the rater has finished no longer dead-ends when there's something to look at. `requestSelfAssignment` returns `reviewAssignmentId` for the most recent set that is confirmed and not yet published; `CanvasCallbackPage.tsx` opens it read-only (`PreviousSetReview.tsx`, via route state `reviewAssignmentId`). Only when nothing is viewable does the "already submitted" card show. **Publishing closes a certification set to its rater (2026-12-20)**, released feedback included, so exam recordings and indicators aren't kept to compare notes on; `getAssignmentTests` refuses a published certification set to anyone but an admin, and its `review` moves to the admin-only `assignment_review_archive/{assignmentId}` (the rater can read their own assignment doc): on **Publish** (`src/lib/reviewArchive.ts`), by the `archivePublishedReview` trigger for any other route, and for sets published earlier when an admin opens Assignments. Standardization feedback stays viewable. My Assignments lists the same viewable sets (`isReviewable`/`useViewableSets`). When the link opens a resit and an earlier set in the same event is still viewable, ScoringPage first offers "Review previous set" / "Start new set". The route-state auto-open now runs once — it used to re-fire after the player closed, which left a just-confirmed set on "Loading…".
- **Resits analysed as separate attempts**: a resit lives in the same event as the first set (same `sessionId`/`sessionName`, different `assignmentId`), so both sets used to merge — one rater element with 8 tests in a Rasch run, and candidates A–H on the Reports page. `raschData.ts` now treats each of a rater's assignments in the chosen event as its own element (`sessionAttempts`, oldest first by earliest score): the latest keeps the plain name and the usual numbering, earlier ones are named "Name (attempt N)" with their own temp number and a "earlier attempt in this event" note in the rater key. This applies everywhere `buildRaschData` is used (Reports' Run analysis, Statistics, the Scores page Facets export) and only to unpublished event scores — a published first attempt is already separate, under the rater's permanent number. On the Reports page an "Attempt" selector appears when the selected rater has more than one set in the event (default: latest); it filters the candidate list to that set and looks the rater number up under the matching name in the active run. Runs saved before this change still have the attempts merged — re-run and save.

- **Reports page — event dropdowns grouped**: both event selectors (rater email and Run analysis) now list "Active" events — any score still unpublished — first, then "Completed (all scores published)" below, each newest first by latest score. Nothing is hidden; an event moves to Completed once everything in it is published.

## User Manual

`/manual` renders the Markdown in `docs/manual/*.md` (`ManualPage.tsx`); the `SECTIONS` list there sets sidebar order and who sees each page (`roles` array, `'all'`, or `'trainer'` for the Courses-tab audience). Keep these pages in step with UI changes — button names in **bold** match the on-screen labels.

### People: sign-in email sync and sign-in links (2026-11-14)

- **`setPersonEmail`** (callable, admin): the People drawer calls it before saving a changed email. If an Auth user exists under the people doc ID it moves that login to the new address (refused if another Auth user already has it, so the record isn't changed either); records with no Auth user are left to the Firestore write. Canvas users' emails still follow Canvas on their next SSO sign-in (`canvasAuth`), and the drawer warns about that when `canvasUserId` is set.
- **`sendSignInLink`** (callable, admin, uses `RESEND_API_KEY`): "Email a sign-in link" in the drawer's Firebase account section. Emails a password-reset link that also states the sign-in address. Creates the Auth user with `uid` = people doc ID if there isn't one (so scores/assignments stay attached); refuses if a different Auth user already owns the email (link it instead) and, if the Auth email differs from the record (changed before `setPersonEmail` existed), moves the login to the record's address first (refused if another Auth user owns it).

- **Bulk sign-in links** (`/admin/sign-in-links`, `SignInLinksPage.tsx`; linked from People and Admin Tools): paste names/emails one per line → matched to `people` by email, then `normName`, with same-surname-and-initial "possible" matches to confirm; unmatched names pick up an email from course-import attendees if one was recorded. **`signInStatus`** (callable, admin) reports which matched people have an Auth user and its email, for the preview. Sending runs sequentially (600 ms apart, for Resend): existing people → optional `setPersonEmail` + record update, then `sendSignInLink`; new people → `invitePerson` with the chosen role. `invitePerson`'s email now also names the sign-in address.

### Standardization ratings as calibration (2026-11-14)

`lib/standardizationCalibration.ts`: when a Standardization test is moved to Certification in the test drawer, saving offers to copy its `standardization_scores` into `scores` as **published** scores (new Certification `testNumber`, `notes` = comments, `fromStandardizationScoreId` = source doc, original assignment/session/rater kept). They then feed `Statistics → Tests → Save calibration` (Rasch over published scores, matched by test number) and the exam pickers' seen-test logic (which reads `scores`), so standardization raters aren't later given that test in an exam. Idempotent: a Certification test's drawer shows "Standardization ratings — Bring N across" for any not yet copied. Copied raters may need **Assign numbers** on Scores. Calibration is only on the pool's scale if the standardization raters are linked to it (e.g. senior raters with many published scores); `canonicalDifficulty` needs `MIN_RATERS_FOR_DIFFICULTY` (10) raters.

## Data access (security pass 2026-12-07)

- `scores` / `standardization_scores`: raters read only their own (queries must filter on `raterId`). They create/edit only for tests on their own unconfirmed, unpublished assignment, and edit only score values (plus `comments` for standardization); `published`/rater/test fields and deletes are admin-only.
- `assignments`: a rater's only writes are `status` → `pending`/`submitted` and setting `confirmedAt`, and none once confirmed or published.
- `test_bank`: admins and trainers only (reference levels, difficulty, anchors). Raters get safe fields of their own assigned tests via the `getAssignmentTests` callable; Feedback Report (senior raters) uses `listTestsForFeedback` (`src/lib/safeTests.ts`).
- `certificates`: admin only. `/validate` calls the public `validateCertificate` function, which caps failed PIN attempts at 10 per certificate per hour (`certificate_validation_attempts`, server-only).
- `practice_scores`: anyone may create and re-submit score values; deletes and other fields admin-only. `benchmark_items`/`benchmark_results` in this project are unused leftovers, now admin-only.
- `canvasEnrollments` (lists a Canvas course's students and emails) now requires admin; it had no auth check until 2026-12-08.
- Recordings: raters get 12-hour signed URLs from `getAssignmentTests` (`shortLivedUrl`); if signing fails (service account lacks Service Account Token Creator on itself) or the file is in the old `raterscores` bucket, the stored URL is returned so playback never breaks. Storage `tests/` SDK reads are admin/trainer only. Admin → Recording links runs `reissueRecordingTokens` (dry run, then real) to replace every recording's download token, one token per file, rewriting `recordingUrl`; old links stop working. Practice sessions no longer store a public `audioUrl` copy; the trainer's player reads the linked test.
- Rules are tested against the emulator with `@firebase/rules-unit-testing` (ad hoc; not yet a committed suite).

## View as (act as a user) (2026-12-21)

Like Canvas's "Act as": People → open a person → **View as {name}** opens a new tab showing the app exactly as they see it, with Firestore/Storage rules applied as them. Not offered for admins or for people with no login yet.

- `startActAs` (`src/lib/actAs.ts`) opens the tab, calls `actAsUser`, and passes the token in the URL hash to `/act-as` (`ActAsPage.tsx`), which wipes it from the address bar and signs in.
- **Per-tab sign-in:** `lib/firebase.ts` gives a tab whose path is `/act-as`, or whose sessionStorage has `ratersystem.actAs`, an auth instance with `browserSessionPersistence`. The normal sign-in (IndexedDB) is shared by every tab of the site, so signing in as someone there would sign the admin out everywhere. Stopping (banner button or Sign out) signs out of that tab only and closes it.
- **Look only:** every Firestore and Storage write rule starts with `notActingAs()`, which refuses a token carrying `impersonatedBy`; `assertAdmin`, `assertTrainer` and `requestSelfAssignment` refuse it too. A save attempted in the tab fails with permission-denied. Any new write rule or data-changing function must keep this guard.
- `AuthContext.actingAsBy` drives an amber banner in `AppShell` and a "Viewing as …" tab title.
- `actAsLog`: one entry per use (admin, person, role, time); admin read, server write only.

## Centre audits (2026-12-27)

`/centre-audits` (admin) and `/audit-upload/:auditId/:token` (public, no login). How to use it: `docs/manual/centre-audits.md`.

- **Code:** `src/features/centreAudits/`, `functions/audits.js` (everything that writes), `functions/auditLogic.js` (when to email or alert; no Firebase). Tests: `node --test` in `functions/`.
- **Form:** `functions/auditForm.js` holds the wording of Centre Audit Form 2022_1 and its validation; `functions/auditPdf.js` draws it (pdf-lib, DejaVu for non-Western names). The upload page gets the wording from the server. If the form is reissued, change it there and bump `VERSION`. Centres can also upload their own form. The online form needs no attachments; the Health & Safety policy is asked for only if new or changed.
- **Cycle:** `requested` → `received` → `signed_off`, or `returned` and back to `received`. `result` is `standard` or `non_standard`. `returned` with `result: 'non_standard'` means the audit is in and only evidence is wanted. Results are limited to `config/audits.signOffEmails` (default Paul). `audit_centres.currentAuditId` is the open audit. Sign-off clears it and moves `nextDue` on a year. The centre drawer saves only the fields that changed, and changing the auditor's email renews the open audit's token (`auditNewLink`), so the old link stops working.
- **Daily run:** `auditDailyRun`, 08:00 Europe/London, the project's first scheduled function. Does nothing until `config/audits.remindersOn` is true. A failed email is retried the next day; missed days produce one email, not several. `auditPreviewRun` is the same code with nothing sent or saved.
- **Uploads:** go through `auditUploadFile`, which checks the link's token, the size (15 MB) and the content type, then saves to Storage `centre-audits/`. There's no client access to that path; admins download through 15-minute signed links.
- **Deploying:** functions and rules aren't deployed by the GitHub Action. Deploy these **before** merging:
  `firebase deploy --only firestore:rules,storage,functions:auditUploadInfo,functions:auditUploadFile,functions:auditRemoveFile,functions:auditSaveDraft,functions:auditSubmit,functions:auditSendNow,functions:auditUploadLink,functions:auditNewLink,functions:auditSharePointSaved,functions:auditFileUrl,functions:auditReview,functions:auditPreviewRun,functions:auditDailyRun,functions:oversightList,functions:oversightSave,functions:oversightPreview,functions:oversightIssue,functions:oversightFileUrl`
  The CLI may ask to enable the Cloud Scheduler API the first time.
- **Oversight Reports:** `/centre-audits/oversight` (admin), `functions/oversight.js` and `oversightPdf.js` (form 2022_1, logos in `functions/assets/`). One `oversight_reports` doc per centre per calendar year, id `{centreId}_{year}`, with every issued version in `issues`. The server decides what can be sent (`problemFor`); decisions are stored against the audit points they were made on, so a later audit asks again.
- **SharePoint copies:** done in the browser with the admin's own Microsoft sign-in, the same connection as certificates (`lib/oneDrive.ts`, `useMsConnection`, `SharePointBar`), to the SUPERADMIN site under `config/audits.sharePointFolder` (default `Centre Audits`) / centre / year. `features/centreAudits/sharePoint.ts` fetches each file through its signed link (needs the bucket CORS in `cors.json`) and PUTs it to Graph, then `auditSharePointSaved` records the folder on `centre_audits.sharePoint` or on the Oversight Report's last `issues` entry. Runs automatically when a result is given or a report is sent, if connected; otherwise the Save to SharePoint buttons. Firebase Storage stays the working copy.
- **Initial audits (2026-12-30):** a centre with `audit_centres.initialAudit: true` (ticked by default for a centre added by hand) opens its next audit with `kind: 'initial'`. `openAudit` keeps the open audit's `kind` in step with the tick until something is sent in. The upload page also takes the **Local Auditor Training Course Record** (`auditUploadFile` with `slot: 'training'`, PDF/JPG/PNG, stored as `trainingRecord`) and the trainer's name (`trainerName`). Signing it off (`auditReview`) counter-signs the record (`functions/trainingRecord.js`: pdf.js finds the "COMPLIANCE MONITORING MANAGER" label on form 2020_1 and pdf-lib draws the signature and date above it, or adds a counter-signature page if there's no text to find), saves it as `trainingRecordSigned`, sends the `welcome` email in Paul's words with both PDFs attached (cc `config/audits.welcomeCc`, replies to the signer), and clears `initialAudit`. The email links to `/trainer-feedback/:auditId/:token` (public), where `auditFeedbackSubmit` stores `feedback` (A–D, 1 = totally satisfied, 5 = totally dissatisfied) once, and emails the signers.
- **Signatures:** each admin's handwritten signature is at Storage `audit-signatures/{uid}` (no client access; Settings → Your signature, through `auditSignature`). It's drawn on signed copies and counter-signed records. Kept out of the repository, which is public. Without one, documents say "Signed electronically" only.
- **Deleting a centre (2026-12-31):** `auditDeleteCentre` (admin) deletes the `audit_centres` doc, its `centre_audits` docs and their Storage folders. It refuses a centre with any `signed_off` audit or an `oversight_reports` doc; the rules still forbid deletes from the client.
- **Audit viewers:** `people.canViewAudits` (People → "Can see Centre Audits") lets a non-admin read `audit_centres`, `centre_audits` and `config/audits` (`isAuditViewer()` in the rules) and download files (`auditFileUrl`). The page and drawer hide every button that writes. Oversight Reports stay admin only.
- **Deploying initial audits:** `firebase deploy --only firestore:rules,functions:auditUploadInfo,functions:auditUploadFile,functions:auditRemoveFile,functions:auditSubmit,functions:auditSendNow,functions:auditUploadLink,functions:auditFileUrl,functions:auditReview,functions:auditPreviewRun,functions:auditDailyRun,functions:auditFeedbackInfo,functions:auditFeedbackSubmit,functions:auditSignature` (the functions now depend on `pdfjs-dist`).
- **Not built:** Senior Examiner assessments and Candidate Feedback aren't held here, so the sender confirms they've been checked.

## Brand fonts and logo (2026-12-30)

Follows the Lenguax Design and Brand Guidelines: Montserrat (`--font-heading`,
applied to `h1`/`h2`) and Source Sans 3, the renamed Source Sans Pro
(`--font-sans`, everything else), both self-hosted via `@fontsource-variable`
and set in `src/index.css`. The public Certificate Validation and centre audit
upload pages (and login and /take-test) show the horizontal wordmark (`src/assets/lenguax-wordmark.png`) at 180 px
(guideline minimum 140 px), in place of "Lenguax" typed as text.

The player shell (`player-src/`: admin preview, exported Versions and
practice exports) matches the live WordPress TEAC player package 2.0.2,
layout included (2026-12-30), so a preview or practice export looks like
the real exam:

- **Fonts**: the same six woff2 files as the package in
  `player-src/assets/fonts/` (Source Sans 3 normal and italic, Montserrat;
  Latin and Latin Extended only, so an export stays offline), declared at
  the top of `player.css` as 'LX Source Sans' and 'LX Montserrat', with the
  package's `--lx-*` colour variables (Cloud Grey page, Charcoal text).
- **Screen modes** (`shared/playerChrome.ts`, a `mode-*` class on
  `.examiner-shell`): setup screens (accept/reject, test data, room setup)
  are a centred white-logo/blue card with the button inside it and the
  address footer, no header or Notes; the question preview drops the Notes
  rail and widens Next; everything else is a prompt screen; the finished or
  rejected screen is a big-logo branded card.
- **Prompt screens**: header with the TEAC logo, "Prompt n of N · slide
  name" over a segmented bar (setup screens and the preview aren't
  counted), test and Part clocks, volume, candidate-window status and the
  candidate's name; the script centred in a white card with no heading;
  on a timed slide a big amber Preparation/Response timer and Start Timer
  button under the script; round play/pause/stop audio buttons.
- **Notes rail**: a "Candidate sees" mini monitor at the top showing the
  panel the candidate window has up (pictures, click to enlarge; the
  on-screen text shrunk to fit; or the TEAC logo), then the notes.
  `shared/candidateView.ts` holds the candidate panel logic, used by both
  the monitor and `candidate.ts`, so the two can't disagree.
- Kept beyond the live package: volume slider, Part clock, candidate
  window status, Open candidate window button, Hide Notes, event log.
  Audio controls stay inline in the script (where `{audio}` markers put
  them) rather than in the Notes rail.

## Last updated

2026-12-31 (Centre audits: Delete centre, for test or mistaken entries with nothing signed off)

2026-12-30 (Centre audits: initial audits with the Local Auditor Training Course Record, counter-signed with the CMM's signature; welcome email; trainer feedback page; look-only access to audits)

2026-12-30 (player shell restyled to match the live TEAC player: branded setup cards, Candidate sees monitor, big timer)

2026-12-30 (player shell: brand fonts, Cloud Grey page)

2026-12-30 (horizontal Lenguax wordmark, `src/assets/lenguax-wordmark.png`, replaces the tall logo at 180 px)

2026-12-30 (Brand fonts Montserrat + Source Sans 3; logo image at 100 px on the login, take-test, Validate and audit upload pages)

2026-12-28 (Centre audits: copies to SharePoint on sign-off and when Oversight Reports are sent; Health & Safety policy optional; review buttons explain the note; centre Save writes only changed fields; new auditor email renews the upload link)

2026-12-27 (Centre audits)

2026-12-21 (View as; Canvas courses can be excluded from /take-test with the "Certification exam" tick box; resits win /take-test's section choice)
