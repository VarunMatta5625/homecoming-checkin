import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { backend } from '../backend/index.ts'
import type { CampusChoice, SignInResult } from '../backend/types.ts'
import { Btn, CampusBadge, Chip, Icon, Logo } from '../components/ui.tsx'
import { DEMO } from '../lib/config.ts'
import { initials } from '../lib/format.ts'
import { prefs } from '../lib/prefs.ts'
import { signInReturnError } from '../lib/signinReturn.ts'

type Who = 'volunteer' | 'staff' | 'admin' | 'unlisted'

/** The Google Developers mark: two chevrons around a dot, in Google's four colours. */
function GoogleDevMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 6 2.5 12 8 18" stroke="#4285F4" />
      <path d="M16 6 21.5 12 16 18" stroke="#34A853" />
      <circle cx="12" cy="12" r="2.2" fill="#EA4335" stroke="none" />
      <path d="M9.5 20.5 14.5 3.5" stroke="#FBBC04" strokeWidth="2.4" />
    </svg>
  )
}

export function SignInScreen() {
  const [busy, setBusy] = useState(false)
  // Back from Google with a refusal (the account hook): "" means the email is not known here.
  const [returned] = useState(signInReturnError)
  const [rejected, setRejected] = useState<string | null>(returned === 'not-listed' ? '' : null)
  const [desk, setDesk] = useState(false)
  const [choices, setChoices] = useState<CampusChoice[] | null>(null)
  // Back from Google with a session, asking the campuses about it. Shown only if it takes a moment.
  const [finding, setFinding] = useState(false)
  const replaced = prefs.use().replaced
  const [error, setError] = useState<string | null>(returned === 'other' ? 'Google sign-in didn’t finish. Try again.' : null)

  const finish = (r: SignInResult) => {
    if ('session' in r) prefs.set({ session: r.session, sessionExpired: false, replaced: false })
    else if ('choose' in r) setChoices(r.choose)
    else if ('rejectedEmail' in r) setRejected(r.rejectedEmail)
    else setError(r.error)
  }

  const run = async (who?: Who) => {
    setBusy(true)
    setError(null)
    try {
      finish(who && backend.signInDemo ? await backend.signInDemo(who) : await backend.signInWithGoogle())
    } catch {
      setError('Couldn’t reach the server. Check your signal and try again.')
    } finally {
      setBusy(false)
    }
  }

  // Back from Google's page: pick up the session it created.
  useEffect(() => {
    const t = setTimeout(() => setFinding(true), 400)
    void backend.resume?.().then((r) => r && finish(r)).catch(() => {}).finally(() => { clearTimeout(t); setFinding(false) })
    return () => clearTimeout(t)
  }, [])

  if (choices)
    return (
      <main className="screen notabs stack" style={{ alignItems: 'center', textAlign: 'center', padding: '72px 24px 0', gap: 10 }}>
        <h1 className="t-title" style={{ margin: 0, fontSize: 26, lineHeight: '32px', fontWeight: 700 }}>Choose your campus</h1>
        <p className="t-body muted" style={{ margin: 0 }}>You can work at more than one campus. You can switch later from the Account menu.</p>
        <div className="group" style={{ margin: '16px 0 0', width: '100%', textAlign: 'left' }}>
          {choices.map((c) => (
            <button key={c.code} type="button" className="cell" onClick={() => { prefs.set({ campusCode: c.code, session: c.session, sessionExpired: false, replaced: false }) }}>
              <CampusBadge code={c.code} size={36} />
              <span className="grow">{c.name}</span>
              <Icon name="chev-r" size="s" className="chev" />
            </button>
          ))}
        </div>
      </main>
    )

  if (rejected !== null)
    return (
      <main className="screen notabs stack" style={{ alignItems: 'center', textAlign: 'center', padding: '72px 24px 0', gap: 10 }}>
        <div style={{ width: 88, height: 88, borderRadius: 44, background: 'var(--warn-bg)', color: 'var(--warn-text)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="help" size="xl" />
        </div>
        <h1 className="t-title" style={{ margin: '12px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 700 }}>You’re not on the list yet</h1>
        <p className="t-body muted" style={{ margin: 0 }}>This app is only for Homecoming volunteers and staff. Ask the volunteer desk to approve your account, then try again.</p>
        {rejected && (
          <div className="card" style={{ marginTop: 16, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left' }}>
            <span className="avatar">{initials(rejected.split('@')[0]!.replace('.', ' '))}</span>
            <div className="stack grow">
              <span className="t-cap muted">Signed in as</span>
              <span className="t-head ellipsis">{rejected}</span>
            </div>
          </div>
        )}
        <div className="stack g2" style={{ width: '100%', marginTop: 12 }}>
          <Btn onClick={() => setRejected(null)}>Try another account</Btn>
          <Btn kind="plain" onClick={() => setDesk(!desk)}>{desk ? 'Hide volunteer desk details' : 'Show volunteer desk details'}</Btn>
          {desk && <div className="note"><Icon name="info" size="m" style={{ color: 'var(--text2)' }} /><span>Tell the desk {rejected ? 'the email shown above' : 'the Google email you just used'}. They add it to the list, then you can sign in again here.</span></div>}
        </div>
      </main>
    )

  return (
    <main className="screen notabs stack" style={{ alignItems: 'center', textAlign: 'center', padding: '56px 24px 0', gap: 10, minHeight: '100dvh' }}>
      <Logo name="homecoming" height={72} />
      <h1 className="lt" style={{ padding: '28px 0 0', fontSize: 30, lineHeight: '36px' }}>Howdy!</h1>
      <p className="t-body muted" style={{ margin: 0, maxWidth: 320 }}>Check guests in at the gate, even when the signal drops.</p>
      <div className="stack g2" style={{ width: '100%', marginTop: 28 }}>
        <Btn kind="google" disabled={busy || finding} onClick={() => void run()}>
          <GoogleDevMark />
          {busy ? 'Signing in…' : finding ? 'Finding your campus…' : 'Continue with Google'}
        </Btn>
        <span className="t-cap muted">Use your GITAM college account</span>
        {error && <div className="err-msg" style={{ justifyContent: 'center' }}><Icon name="alert" size="s" />{error}</div>}
        {replaced && !error && <div className="note"><Icon name="info" size="m" style={{ color: 'var(--text2)' }} /><span>You were signed out because this account signed in on another device.</span></div>}
      </div>

      {DEMO && (
        <div className="stack g2" style={{ width: '100%', marginTop: 28, border: '1.5px dashed var(--sep)', borderRadius: 14, padding: 12, textAlign: 'left' }}>
          <span className="t-cap muted" style={{ fontWeight: 600 }}>DEMO · sign in as</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['volunteer', 'staff', 'admin', 'unlisted'] as Who[]).map((w) => (
              <button key={w} type="button" className="fchip" disabled={busy} onClick={() => void run(w)}>
                {w === 'unlisted' ? 'Not on the list' : w[0]!.toUpperCase() + w.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div style={{ flex: 1 }} />
      <div style={{ padding: '24px 0', display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text2)' }}>
        <Logo name="gitam" height={32} />
      </div>
      <Chip kind="outline" icon="wifi-off">Works offline once your phone is set up</Chip>
      <Link to="/privacy" className="t-cap muted" style={{ padding: '8px 0 4px' }}>
        Privacy policy
      </Link>
    </main>
  )
}
