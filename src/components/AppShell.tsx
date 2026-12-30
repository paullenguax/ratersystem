import { useEffect } from 'react'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import logo from '@/assets/lenguax-logo.png'
import { signOut } from 'firebase/auth'
import {
  LayoutDashboard, Users, FileAudio, CalendarDays,
  ClipboardList, ClipboardCheck, SlidersHorizontal, Star, BarChart2,
  FileText, Award, Settings, LogOut, MessageSquare, FileCheck, Activity,
  MonitorPlay, Gauge, Headphones, BookOpen, GraduationCap, Languages, Eye,
} from 'lucide-react'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup,
  SidebarGroupContent, SidebarHeader, SidebarMenu,
  SidebarMenuButton, SidebarMenuItem, SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { auth } from '@/lib/firebase'
import { useAuth } from '@/context/AuthContext'
import { stopActAs } from '@/lib/actAs'
import { Button } from '@/components/ui/button'

const ALL_NAV = [
  { label: 'Dashboard',   path: '/',            icon: LayoutDashboard,    roles: ['admin', 'senior_rater', 'trainee', 'examiner'] },
  { label: 'People',      path: '/people',      icon: Users,               roles: ['admin'] },
  { label: 'Test Bank',   path: '/test-bank',   icon: FileAudio,           roles: ['admin'] },
  { label: 'Events',      path: '/sessions',    icon: CalendarDays,        roles: ['admin'] },
  { label: 'Courses',     path: '/courses',     icon: GraduationCap,       trainerOnly: true },
  { label: 'Assignments', path: '/assignments', icon: ClipboardList,       roles: ['admin'] },
  { label: 'Scoring',     path: '/scoring',     icon: SlidersHorizontal,   roles: ['admin', 'senior_rater', 'trainee'] },
  { label: 'Standardization', path: '/standardization', icon: Gauge,       standardizationOnly: true },
  { label: 'Scores',      path: '/scores',      icon: Star,                roles: ['admin'] },
  { label: 'Standardization Results', path: '/standardization-results', icon: Gauge, roles: ['admin'] },
  { label: 'Statistics',  path: '/statistics',  icon: BarChart2,           roles: ['admin'] },
  { label: 'Reports',         path: '/reports',         icon: FileText,       roles: ['admin'] },
  { label: 'Feedback',        path: '/feedback-report', icon: MessageSquare,  roles: ['admin', 'senior_rater'] },
  { label: 'Certificates',    path: '/certificates',    icon: Award,          roles: ['admin'] },
  { label: 'Official Forms',  path: '/official-forms',  icon: FileCheck,      roles: ['admin'] },
  { label: 'Centre Audits',   path: '/centre-audits',   icon: ClipboardCheck, roles: ['admin'], auditOnly: true },
  { label: 'Benchmark',       path: '/benchmark',       icon: Activity,       roles: ['admin'] },
  { label: 'Admin',        path: '/admin',        icon: Settings,            roles: ['admin'] },
  { label: 'Test Versions', path: '/test-versions', icon: MonitorPlay,       roles: ['admin'] },
  { label: 'Accent Course', path: '/accent-course', icon: Languages,         roles: ['admin'] },
  { label: 'Sample Collection', path: '/sample-collection', icon: Headphones, roles: ['admin', 'senior_rater', 'trainee'] },
  { label: 'User Manual',   path: '/manual',      icon: BookOpen,            roles: ['admin', 'senior_rater', 'trainee', 'examiner'] },
] as const

export function AppShell() {
  const { user, role, canStandardize, isTrainer, canViewAudits, actingAsBy, name } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const navItems = ALL_NAV.filter((item) =>
    'standardizationOnly' in item
      ? role === 'admin' || role === 'examiner' || canStandardize
      : 'trainerOnly' in item
        ? isTrainer
        : 'auditOnly' in item
        ? canViewAudits
        : role && (item.roles as readonly string[]).includes(role)
  )

  function isActive(path: string) {
    return path === '/' ? location.pathname === '/' : location.pathname.startsWith(path)
  }

  // Tell an act-as tab apart from the admin's own tabs in the tab strip
  useEffect(() => {
    if (!actingAsBy) return
    const prev = document.title
    document.title = `Viewing as ${name || user?.email || 'user'} — ${prev}`
    return () => { document.title = prev }
  }, [actingAsBy, name, user])

  async function handleSignOut() {
    if (actingAsBy) return stopActAs()
    await signOut(auth)
    navigate('/login')
  }

  return (
    <SidebarProvider>
      <div className="flex h-screen w-full overflow-hidden">
        <Sidebar>
          <SidebarHeader className="px-4 py-4 border-b border-sidebar-border">
            <div className="flex items-center gap-3">
              <img src={logo} alt="Lenguax" className="w-9 h-9 object-contain shrink-0" />
              <div>
                <p className="text-sm font-semibold leading-tight">Lenguax Aviation English</p>
                <p className="text-xs text-sidebar-foreground/60 leading-tight">Rater Admin System</p>
              </div>
            </div>
          </SidebarHeader>

          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navItems.map((item) => (
                    <SidebarMenuItem key={item.path}>
                      <SidebarMenuButton
                        isActive={isActive(item.path)}
                        render={<NavLink to={item.path} />}
                      >
                        <item.icon className="size-4" />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter className="px-2 py-3 border-t">
            <div className="px-2 py-1 text-xs text-muted-foreground truncate">
              {user?.email}
            </div>
            {/* Deploy marker — same value as the login screen; lets you
               confirm a push has cleared the SiteGround cache from anywhere
               in the app, not just the logged-out state. */}
            <div
              className="px-2 pb-1 font-mono text-[10px] text-muted-foreground/60 truncate"
              title={`build ${__BUILD_TIME__}`}
            >
              build {__BUILD_ID__}
            </div>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={handleSignOut}>
                  <LogOut className="size-4" />
                  <span>Sign out</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>

        <div className="flex flex-col flex-1 overflow-hidden">
          {actingAsBy && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 bg-amber-100 text-amber-950 border-b border-amber-300 text-sm shrink-0">
              <Eye className="size-4 shrink-0" aria-hidden />
              <span>
                <strong>Viewing as {name || user?.email}</strong> ({role?.replace('_', ' ')}). Look only: nothing can be saved in this tab.
              </span>
              <Button size="sm" variant="outline" className="ml-auto bg-white" onClick={() => stopActAs()}>
                Stop viewing
              </Button>
            </div>
          )}
          <header className="flex items-center h-12 px-4 border-b shrink-0">
            <SidebarTrigger />
          </header>
          <main className="flex-1 overflow-auto p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  )
}
