import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AccountSheet } from './components/AccountSheet.tsx'
import { RefreshSheet } from './components/RefreshSheet.tsx'
import { TabBar } from './components/layout.tsx'
import { Sprite } from './components/ui.tsx'
import type { AdminPath } from './lib/adminPages.ts'
import { hasRole, isViewer } from './lib/types.ts'
import { prefs } from './lib/prefs.ts'
import { startSync } from './lib/sync.ts'
import { ui } from './lib/ui.ts'
import { ActivityScreen } from './screens/Activity.tsx'
import { ScanScreen } from './screens/Scan.tsx'
import { SearchScreen } from './screens/Search.tsx'
import { SetupScreen } from './screens/Setup.tsx'
import { PrivacyScreen } from './screens/Privacy.tsx'
import { GuestPassScreen } from './screens/GuestPass.tsx'
import { SignInScreen } from './screens/SignIn.tsx'
import { AccessRemovedScreen } from './screens/AccessRemoved.tsx'
import { ReplacedScreen } from './screens/Replaced.tsx'

// Screens people open less often load on demand. The service worker precaches every chunk, so they still work offline.
const ADMIN_SCREENS: Record<AdminPath, LazyExoticComponent<ComponentType>> = {
  '/admin/users': lazy(() => import('./screens/Admin.tsx').then((m) => ({ default: m.UsersScreen }))),
  '/admin/import': lazy(() => import('./screens/Import.tsx').then((m) => ({ default: m.ImportScreen }))),
  '/admin/audit': lazy(() => import('./screens/Audit.tsx').then((m) => ({ default: m.AuditScreen }))),
  '/admin/devices': lazy(() => import('./screens/Devices.tsx').then((m) => ({ default: m.DevicesScreen }))),
  '/admin/counters': lazy(() => import('./screens/Counters.tsx').then((m) => ({ default: m.CountersScreen }))),
  '/admin/flush': lazy(() => import('./screens/Flush.tsx').then((m) => ({ default: m.FlushScreen }))),
}
const GuestDetailScreen = lazy(() => import('./screens/GuestDetail.tsx').then((m) => ({ default: m.GuestDetailScreen })))
const RegisterScreen = lazy(() => import('./screens/Register.tsx').then((m) => ({ default: m.RegisterScreen })))
const ReviewScreen = lazy(() => import('./screens/Review.tsx').then((m) => ({ default: m.ReviewScreen })))
const StatsScreen = lazy(() => import('./screens/Stats.tsx').then((m) => ({ default: m.StatsScreen })))

export default function App() {
  const p = prefs.use()
  const { pathname } = useLocation()
  useEffect(() => startSync(), [])
  return (
    <div className="gh app">
      <Sprite />
      {/* Public pages: Google and guests open the privacy policy, and guests their pass, without signing in. */}
      {pathname === '/privacy' ? <PrivacyScreen /> : pathname === '/pass' ? <GuestPassScreen /> : !p.session ? <SignInScreen /> : p.accessRemoved ? <AccessRemovedScreen /> : p.replaced ? <ReplacedScreen /> : !p.rosterAt || (!p.counter && !isViewer(p.session)) ? <SetupScreen /> : <Shell />}
    </div>
  )
}

function Shell() {
  const role = prefs.use().session
  const { account, refresh } = ui.use()
  const admin = hasRole(role, 'admin')
  // Staff only look: Stats and the alumni directory.
  if (isViewer(role)) {
    return (
      <>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/stats" element={<StatsScreen />} />
            <Route path="/search" element={<SearchScreen />} />
            <Route path="*" element={<Navigate to="/stats" replace />} />
          </Routes>
        </Suspense>
        <TabBar />
        {account && <AccountSheet />}
        {refresh && <RefreshSheet />}
      </>
    )
  }
  return (
    <>
      <Suspense fallback={null}>
      <Routes>
        <Route path="/scan" element={<ScanScreen />} />
        <Route path="/search" element={<SearchScreen />} />
        <Route path="/register" element={<RegisterScreen />} />
        <Route path="/activity" element={<ActivityScreen />} />
        <Route path="/guest/:id" element={<GuestDetailScreen />} />
        {admin && <Route path="/stats" element={<StatsScreen />} />}
        {admin && <Route path="/stats/review" element={<ReviewScreen />} />}
        {admin && (Object.keys(ADMIN_SCREENS) as AdminPath[]).map((path) => {
          const Screen = ADMIN_SCREENS[path]
          return <Route key={path} path={path} element={<Screen />} />
        })}
        <Route path="*" element={<Navigate to="/scan" replace />} />
      </Routes>
      </Suspense>
      <TabBar />
      {account && <AccountSheet />}
      {refresh && <RefreshSheet />}
    </>
  )
}
