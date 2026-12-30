import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/context/AuthContext'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import { AppShell } from '@/components/AppShell'
import { LoginPage } from '@/features/auth/LoginPage'
import { TakeTestPage } from '@/features/auth/TakeTestPage'
import { CanvasCallbackPage } from '@/features/auth/CanvasCallbackPage'
import { ActAsPage } from '@/features/auth/ActAsPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { PeoplePage } from '@/features/people/PeoplePage'
import { TestBankPage } from '@/features/testBank/TestBankPage'
import { StorylineTestsPage } from '@/features/storyline/StorylineTestsPage'
import { StorylineVersionsPage } from '@/features/storyline/StorylineVersionsPage'
import { StorylineVersionEditorPage } from '@/features/storyline/StorylineVersionEditorPage'
import { StorylineTemplateEditorPage } from '@/features/storyline/StorylineTemplateEditorPage'
import { StorylinePartsPage } from '@/features/storyline/StorylinePartsPage'
import { StorylinePartEditorPage } from '@/features/storyline/StorylinePartEditorPage'
import { StorylineThemeRulesPage } from '@/features/storyline/StorylineThemeRulesPage'
import { StorylineTestContentEditorPage } from '@/features/storyline/StorylineTestContentEditorPage'
import { SampleCollectionPage } from '@/features/storyline/SampleCollectionPage'
import { StorylineActivityPage } from '@/features/storyline/StorylineActivityPage'
import { StorylineMediaCheckPage } from '@/features/storyline/StorylineMediaCheckPage'
// Lazy — react-markdown + remark-gfm + the bundled manual content is a
// chunk of weight nobody needs until they open /manual.
const ManualPage = lazy(() =>
  import('@/features/manual/ManualPage').then(m => ({ default: m.ManualPage })),
)
import { SessionsPage } from '@/features/sessions/SessionsPage'
import { CoursesPage } from '@/features/courses/CoursesPage'
import { CourseDetailPage } from '@/features/courses/CourseDetailPage'
import { SharedMaterialsPage } from '@/features/courses/SharedMaterialsPage'
import { MaterialEditorPage } from '@/features/courses/MaterialEditorPage'
import { ImportCoursesPage } from '@/features/courses/ImportCoursesPage'
import { TeachPage } from '@/features/courses/TeachPage'
import { ClassScreenPage } from '@/features/courses/ClassScreenPage'
import { DocTabPage } from '@/features/courses/DocTabPage'
import { AssignmentsPage } from '@/features/assignments/AssignmentsPage'
import { AssignmentReviewPage } from '@/features/assignments/AssignmentReviewPage'
import { QuickEntryPage } from '@/features/assignments/QuickEntryPage'
import { ScoringPage } from '@/features/scoring/ScoringPage'
import { StandardizationPlayerPage } from '@/features/standardization/StandardizationPlayerPage'
import { StandardizationResultsPage } from '@/features/standardization/StandardizationResultsPage'
import { StatisticsPage } from '@/features/statistics/StatisticsPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { ScoresPage } from '@/features/scores/ScoresPage'
import { AdminPage } from '@/features/admin/AdminPage'
import { CanvasSyncPage } from '@/features/admin/CanvasSyncPage'
import { CanvasEnrollPage } from '@/features/admin/CanvasEnrollPage'
import { SignInLinksPage } from '@/features/admin/SignInLinksPage'
import { CanvasAuditPage } from '@/features/admin/CanvasAuditPage'
import { EnrollmentLogPage } from '@/features/admin/EnrollmentLogPage'
import { AutoAssignPage } from '@/features/admin/AutoAssignPage'
import { ImportHistoricalScoresPage } from '@/features/admin/ImportHistoricalScoresPage'
import { CertAssetsPage } from '@/features/admin/CertAssetsPage'
import { PronunciationAdminPage } from '@/features/admin/PronunciationAdminPage'
import { CertificatesPage } from '@/features/certificates/CertificatesPage'
import { OfficialFormsPage } from '@/features/officialForms/OfficialFormsPage'
import { ValidatePage } from '@/features/certificates/ValidatePage'
import { FeedbackReportPage } from '@/features/feedbackReport/FeedbackReportPage'
import { BenchmarkPage } from '@/features/benchmark/BenchmarkPage'
import { AccentCoursePage } from '@/features/accentCourse/AccentCoursePage'
import { PracticePage } from '@/features/practice/PracticePage'
import { PracticeScorePage } from '@/features/practice/PracticeScorePage'
import { CentreAuditsPage } from '@/features/centreAudits/CentreAuditsPage'
import { OversightPage } from '@/features/centreAudits/OversightPage'
import { AuditUploadPage } from '@/features/centreAudits/AuditUploadPage'
import { TrainerFeedbackPage } from '@/features/centreAudits/TrainerFeedbackPage'

const queryClient = new QueryClient()

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter basename="/ratersystem">
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/take-test" element={<TakeTestPage />} />
              <Route path="/validate/:certNumber" element={<ValidatePage />} />
              <Route path="/validate" element={<ValidatePage />} />
              <Route path="/audit-upload/:auditId/:token" element={<AuditUploadPage />} />
              <Route path="/trainer-feedback/:auditId/:token" element={<TrainerFeedbackPage />} />
              <Route path="/auth/canvas/callback" element={<CanvasCallbackPage />} />
              <Route path="/act-as" element={<ActAsPage />} />
              <Route path="/practice/:code" element={<PracticeScorePage />} />
              {/* Outside AppShell: it's the window the class sees */}
              <Route path="/courses/:courseId/screen" element={<ProtectedRoute requireTrainer><ClassScreenPage /></ProtectedRoute>} />
              {/* A document in its own tab, full height */}
              <Route path="/courses/materials/:materialId/view" element={<ProtectedRoute requireTrainer><DocTabPage /></ProtectedRoute>} />

              <Route
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              >
                <Route index element={<DashboardPage />} />
                <Route path="manual" element={<Suspense fallback={null}><ManualPage /></Suspense>} />
                <Route path="manual/:slug" element={<Suspense fallback={null}><ManualPage /></Suspense>} />
                <Route path="people"      element={<ProtectedRoute allowedRoles={['admin']}><PeoplePage /></ProtectedRoute>} />
                <Route path="test-bank"   element={<ProtectedRoute allowedRoles={['admin']}><TestBankPage /></ProtectedRoute>} />
                <Route path="sample-collection" element={<ProtectedRoute allowedRoles={['admin', 'senior_rater', 'trainee']}><SampleCollectionPage /></ProtectedRoute>} />
                <Route path="test-versions" element={<ProtectedRoute allowedRoles={['admin']}><StorylineTestsPage /></ProtectedRoute>} />
                <Route path="test-versions/template" element={<ProtectedRoute allowedRoles={['admin']}><StorylineTemplateEditorPage /></ProtectedRoute>} />
                <Route path="test-versions/parts" element={<ProtectedRoute allowedRoles={['admin']}><StorylinePartsPage /></ProtectedRoute>} />
                <Route path="test-versions/parts/:partId/edit" element={<ProtectedRoute allowedRoles={['admin']}><StorylinePartEditorPage /></ProtectedRoute>} />
                <Route path="test-versions/themes" element={<ProtectedRoute allowedRoles={['admin']}><StorylineThemeRulesPage /></ProtectedRoute>} />
                <Route path="test-versions/activity" element={<ProtectedRoute allowedRoles={['admin']}><StorylineActivityPage /></ProtectedRoute>} />
                <Route path="test-versions/media-check" element={<ProtectedRoute allowedRoles={['admin']}><StorylineMediaCheckPage /></ProtectedRoute>} />
                <Route path="test-versions/:testId/content" element={<ProtectedRoute allowedRoles={['admin']}><StorylineTestContentEditorPage /></ProtectedRoute>} />
                <Route path="test-versions/:testId" element={<ProtectedRoute allowedRoles={['admin']}><StorylineVersionsPage /></ProtectedRoute>} />
                <Route path="test-versions/:testId/versions/:versionId/edit" element={<ProtectedRoute allowedRoles={['admin']}><StorylineVersionEditorPage /></ProtectedRoute>} />
                <Route path="sessions"    element={<ProtectedRoute allowedRoles={['admin']}><SessionsPage /></ProtectedRoute>} />
                <Route path="courses"     element={<ProtectedRoute requireTrainer><CoursesPage /></ProtectedRoute>} />
                <Route path="courses/import" element={<ProtectedRoute requireTrainer><ImportCoursesPage /></ProtectedRoute>} />
                <Route path="courses/materials" element={<ProtectedRoute requireTrainer><SharedMaterialsPage /></ProtectedRoute>} />
                <Route path="courses/materials/:materialId" element={<ProtectedRoute requireTrainer><MaterialEditorPage /></ProtectedRoute>} />
                <Route path="courses/:courseId/teach" element={<ProtectedRoute requireTrainer><TeachPage /></ProtectedRoute>} />
                <Route path="courses/:courseId" element={<ProtectedRoute requireTrainer><CourseDetailPage /></ProtectedRoute>} />
                <Route path="assignments" element={<AssignmentsPage />} />
                <Route path="assignments/quick-entry" element={<ProtectedRoute allowedRoles={['admin']}><QuickEntryPage /></ProtectedRoute>} />
                <Route path="assignments/:assignmentId" element={<ProtectedRoute allowedRoles={['admin']}><AssignmentReviewPage /></ProtectedRoute>} />
                <Route path="scoring"     element={<ScoringPage />} />
                <Route path="standardization" element={<ProtectedRoute requireStandardization><StandardizationPlayerPage /></ProtectedRoute>} />
                <Route path="standardization-results" element={<ProtectedRoute allowedRoles={['admin']}><StandardizationResultsPage /></ProtectedRoute>} />
                <Route path="scores"      element={<ProtectedRoute allowedRoles={['admin']}><ScoresPage /></ProtectedRoute>} />
                <Route path="statistics"  element={<ProtectedRoute allowedRoles={['admin']}><StatisticsPage /></ProtectedRoute>} />
                <Route path="reports"          element={<ProtectedRoute allowedRoles={['admin']}><ReportsPage /></ProtectedRoute>} />
                <Route path="feedback-report" element={<ProtectedRoute allowedRoles={['admin', 'senior_rater']}><FeedbackReportPage /></ProtectedRoute>} />
                <Route path="certificates"   element={<ProtectedRoute allowedRoles={['admin']}><CertificatesPage /></ProtectedRoute>} />
                <Route path="centre-audits" element={<ProtectedRoute requireAuditViewer><CentreAuditsPage /></ProtectedRoute>} />
                <Route path="centre-audits/oversight" element={<ProtectedRoute allowedRoles={['admin']}><OversightPage /></ProtectedRoute>} />
                <Route path="official-forms" element={<ProtectedRoute allowedRoles={['admin']}><OfficialFormsPage /></ProtectedRoute>} />
                <Route path="benchmark"   element={<ProtectedRoute allowedRoles={['admin']}><BenchmarkPage /></ProtectedRoute>} />
                <Route path="accent-course" element={<ProtectedRoute allowedRoles={['admin']}><AccentCoursePage /></ProtectedRoute>} />
                <Route path="practice"   element={<ProtectedRoute allowedRoles={['admin']}><PracticePage /></ProtectedRoute>} />
                <Route path="admin"       element={<ProtectedRoute allowedRoles={['admin']}><AdminPage /></ProtectedRoute>} />
                <Route path="admin/canvas-sync"    element={<ProtectedRoute allowedRoles={['admin']}><CanvasSyncPage /></ProtectedRoute>} />
                <Route path="admin/sign-in-links"  element={<ProtectedRoute allowedRoles={['admin']}><SignInLinksPage /></ProtectedRoute>} />
                <Route path="admin/canvas-enroll"  element={<ProtectedRoute allowedRoles={['admin']}><CanvasEnrollPage /></ProtectedRoute>} />
                <Route path="admin/canvas-audit"   element={<ProtectedRoute allowedRoles={['admin']}><CanvasAuditPage /></ProtectedRoute>} />
                <Route path="admin/enrollment-log" element={<ProtectedRoute allowedRoles={['admin']}><EnrollmentLogPage /></ProtectedRoute>} />
                <Route path="admin/auto-assign"    element={<ProtectedRoute allowedRoles={['admin']}><AutoAssignPage /></ProtectedRoute>} />
                <Route path="admin/import-historical-scores" element={<ProtectedRoute allowedRoles={['admin']}><ImportHistoricalScoresPage /></ProtectedRoute>} />
                <Route path="admin/cert-assets"        element={<ProtectedRoute allowedRoles={['admin']}><CertAssetsPage /></ProtectedRoute>} />
                <Route path="admin/pronunciation"      element={<ProtectedRoute allowedRoles={['admin']}><PronunciationAdminPage /></ProtectedRoute>} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  )
}
