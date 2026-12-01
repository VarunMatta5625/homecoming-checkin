import { useEffect, useState } from 'react'
import { backend } from '../backend/index.ts'
import { Btn, Empty } from '../components/ui.tsx'
import { resumeSession } from '../components/layout.tsx'
import { pendingCount, signOutAndWipe } from '../lib/actions.ts'
import { plural } from '../lib/format.ts'
import { useSyncStatus } from '../lib/hooks.ts'

/**
 * This account signed in on another device, so this one was signed out (one account, one device at a time).
 * With nothing unsent the phone clears itself and goes to the sign-in screen. With scans still unsent (they could not be
 * sent before the sign-out) it keeps them and waits: signing in again here sends them, and signs the other device out.
 */
export function ReplacedScreen() {
  const status = useSyncStatus()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    void (async () => {
      // Back from Google with a new sign-in: finish it first. Without one, an empty phone signs itself out.
      const r = await backend.resume?.().catch(() => null)
      if (dead) return
      if (r) return setError(await resumeSession(r))
      // Ask the local database itself: the live count reads 0 until its first query returns, and wiping then would delete unsent scans.
      if ((await pendingCount()) === 0) void signOutAndWipe()
    })()
    return () => {
      dead = true
    }
    // runs when the unsent count changes, which is when an empty phone may sign out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.pending])
  return (
    <main className="screen notabs">
      <Empty
        icon="lock"
        tone="warn"
        title="Signed in on another device"
        body={
          status.pending
            ? 'This account signed in on another device, so this one was signed out. ' + plural(status.pending, 'change') + ' on this phone ' + (status.pending === 1 ? 'is' : 'are') + ' safe and will be sent when you sign in again here. That signs the other device out.'
            : 'This account signed in on another device, so this one is being signed out.'
        }
      >
        {status.pending > 0 && (
          <>
            <Btn
              disabled={busy}
              onClick={() => {
                setBusy(true)
                setError(null)
                void backend.signInWithGoogle().then(() => setBusy(false), () => setBusy(false))
              }}
            >
              {busy ? 'Signing in…' : 'Sign in again to send them'}
            </Btn>
            {error && <div className="err-msg" style={{ justifyContent: 'center' }}>{error}</div>}
            <Btn kind="destructive" onClick={() => void signOutAndWipe()}>Sign out and delete unsent changes</Btn>
          </>
        )}
      </Empty>
    </main>
  )
}
