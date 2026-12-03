import { useEffect, useState } from 'react'
import { Qr } from '../components/Qr.tsx'
import { Empty } from '../components/ui.tsx'
import { useCampus } from '../lib/campus.ts'
import { qrPayload } from '../lib/ids.ts'
import { parsePassLink } from '../lib/passLink.ts'

/** Public page at /pass: the guest's own QR, drawn from the link. It reads nothing from the server. */
export function GuestPassScreen() {
  const EVENT_NAME = useCampus().eventName
  const [hash, setHash] = useState(location.hash)
  // Opening a second pass link in the same tab only changes the part after "#".
  useEffect(() => {
    const read = () => setHash(location.hash)
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [])
  const pass = parsePassLink(hash)

  if (!pass)
    return (
      <main className="screen notabs">
        <Empty icon="help" title="This pass link is incomplete" body="Open the whole link from your WhatsApp message, or give your name at the desk." />
      </main>
    )

  return (
    <main className="screen notabs stack" style={{ alignItems: 'center', textAlign: 'center', padding: '40px 24px', gap: 12 }}>
      <p className="t-sub muted" style={{ margin: 0 }}>GITAM {EVENT_NAME}</p>
      <h1 className="t-title" style={{ margin: 0, fontSize: 26, lineHeight: '32px', fontWeight: 700 }}>{pass.name || 'Your pass'}</h1>
      <div className="card stack" style={{ padding: 16, alignItems: 'center', gap: 12, boxShadow: 'var(--shadow)' }}>
        <Qr text={qrPayload(pass.token, pass.passCode.split('-')[0]!)} size={240} label={'QR pass ' + pass.passCode} />
        <div className="stack" style={{ alignItems: 'center' }}>
          <span className="t-cap muted">PASS CODE</span>
          <span style={{ fontSize: 26, fontWeight: 700, letterSpacing: 3 }}>{pass.passCode}</span>
        </div>
      </div>
      <p className="t-body muted" style={{ margin: 0 }}>Show this at the counter. Take a screenshot to keep it without internet.</p>
    </main>
  )
}
