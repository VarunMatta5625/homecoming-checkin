import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { backend } from '../backend/index.ts'
import { counterLabel, useRegistration } from '../lib/counters.ts'
import { applyUpdate } from '../lib/update.ts'
import { pendingCount, startOver } from '../lib/actions.ts'
import { useSyncStatus } from '../lib/hooks.ts'
import { prefs } from '../lib/prefs.ts'
import { ui } from '../lib/ui.ts'
import { hasRole, isViewer } from '../lib/types.ts'
import { Banner, Btn, Icon, NavBar, SyncPill } from './ui.tsx'
import type { SignInResult } from '../backend/types.ts'
import type { IconName } from './sprite.ts'

export function TopRow() {
  const p = prefs.use()
  const status = useSyncStatus()
  return (
    <div className="navrow">
      <button type="button" className="chip neutral counter-btn" aria-label={isViewer(p.session) ? 'Account' : 'Account and counter'} onClick={() => ui.set({ account: true })}>
        <Icon name={isViewer(p.session) ? 'user' : 'login'} size="s" />
        {isViewer(p.session) ? (p.session?.name ?? 'Account') : counterLabel(p.counter ?? '')}
        <Icon name="chev-d" size="s" />
      </button>
      <SyncPill status={status} />
    </div>
  )
}

/** Session expired and update available. Never wipes anything. */
export function Banners({ className }: { className?: string }) {
  const p = prefs.use()
  const status = useSyncStatus()
  const reauthError = useFinishReauth()
  const { needRefresh, updateSW, dbUpdated } = ui.use()
  return (
    <div className={className}>
      {p.sessionExpired && (
        <Banner kind="warn" icon="lock" title="Please sign in again" action={<SignInAgain />}>
          Your session ended. {status.pending ? 'Your ' + status.pending + ' changes are safe on this phone and will sync after you sign in.' : 'You can keep scanning offline.'}
          {reauthError && <strong> {reauthError} To use another account, sign out from the Account menu.</strong>}
        </Banner>
      )}
      {dbUpdated && (
        <Banner kind="warn" icon="refresh" title="Reload this page" action={<Btn kind="secondary" sm onClick={() => location.reload()}>Reload</Btn>}>
          The app was updated in another window. Reload here too. Nothing on this phone is lost.
        </Banner>
      )}
      {needRefresh && updateSW && status.pending - status.failed === 0 && (  // refused items never send, so they must not block an update
        <Banner kind="info" icon="download" title="Update available" action={<Btn kind="secondary" sm onClick={() => void applyUpdate()}>Update now</Btn>}>
          A new version is ready. It only installs when you tap Update.
        </Banner>
      )}
    </div>
  )
}

/** Only the same person can resume: a different account would mix two people's unsynced changes. Returns an error text, or null. */
export async function resumeSession(r: SignInResult): Promise<string | null> {
  if ('error' in r) return r.error
  if ('rejectedEmail' in r) return 'That account isn’t on the list.'
  if ('choose' in r) return 'Sign out from the Account menu, then sign in again to choose a campus.'
  if (r.session.actorId !== prefs.get().session?.actorId) {
    // Unsynced changes belong to the old account. With none, the new person simply takes over this phone.
    if ((await pendingCount()) === 0) {
      await startOver(r.session)
      return null
    }
    return 'Sign in with ' + (prefs.get().session?.email ?? 'the same account') + ' to keep your saved changes.'
  }
  prefs.set({ session: r.session, sessionExpired: false, replaced: false })
  return null
}

/** Google sign-in leaves the page, so the button's own handler is gone when it comes back: finish the sign-in here. */
function useFinishReauth() {
  const expired = prefs.use().sessionExpired
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!expired) return
    let dead = false
    backend.resume?.().then(async (r) => { if (r && !dead) setError(await resumeSession(r)) }).catch(() => {})
    return () => { dead = true }
  }, [expired])
  return expired ? error : null
}

function SignInAgain() {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <Btn
        sm
        onClick={async () => {
          const r = await backend.signInWithGoogle()
          await resumeSession(r)
        }}
      >
        Sign in with Google
      </Btn>
      <Btn kind="gray" sm onClick={() => prefs.set({ sessionExpired: false })}>
        Keep scanning offline
      </Btn>
    </div>
  )
}

export function Screen({ title, children, topRow = true }: { title?: string; children: ReactNode; topRow?: boolean }) {
  return (
    <main className="screen">
      {topRow && <TopRow />}
      <Banners />
      {title && <h1 className="lt">{title}</h1>}
      {children}
    </main>
  )
}

/** A pushed admin page: back bar and title, no tab row. */
export function Page({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <main className="screen" style={{ paddingTop: 0 }}>
      <NavBar back="Back" onBack={() => (history.length > 1 ? navigate(-1) : navigate('/scan', { replace: true }))} title={title} right={right} />
      <div style={{ height: 16 }} />
      {children}
    </main>
  )
}

interface Tab {
  to: string
  label: string
  icon: IconName
}

export function TabBar() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const p = prefs.use()
  const { allowed: canRegister } = useRegistration()
  const tabs: Tab[] = [
    { to: '/scan', label: 'Scan', icon: 'scan' },
    { to: '/search', label: 'Search', icon: 'search' },
    ...(canRegister ? [{ to: '/register', label: 'Register', icon: 'user-plus' as const }] : []),
    { to: '/activity', label: 'Activity', icon: 'history' },
  ]
  if (hasRole(p.session, 'admin')) tabs.push({ to: '/stats', label: 'Stats', icon: 'chart' })
  if (isViewer(p.session)) tabs.splice(0, tabs.length, { to: '/stats', label: 'Stats', icon: 'chart' }, { to: '/search', label: 'Alumni', icon: 'users' })
  const active = pathname.startsWith('/guest') ? '/search' : '/' + pathname.split('/')[1]
  return (
    <nav className="tabbar" aria-label="Tabs">
      {tabs.map((t) => (
        <button key={t.to} type="button" className={'tab' + (t.to === active ? ' on' : '')} aria-current={t.to === active ? 'page' : undefined} onClick={() => navigate(t.to, { replace: true })}>
          <Icon name={t.icon} size="l" />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  )
}
