import { useState, type RefObject } from 'react'
import { Btn } from '../components/ui.tsx'
import { shareOrSave, statsImages } from '../lib/statsShot.ts'

/** Share button above the view switch. Give it a new `key` when the view changes, so a prepared picture is never stale. */
export function ShareStats({ target, title, sub, fileName }: { target: RefObject<HTMLDivElement | null>; title: string; sub: string; fileName: string }) {
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState<File[] | null>(null)
  const [note, setNote] = useState('')

  const share = async () => {
    setBusy(true)
    setNote('')
    try {
      const files = ready ?? (await statsImages(target.current!, title, sub, fileName))
      const result = await shareOrSave(files)
      setReady(result === 'blocked' ? files : null)
      if (result === 'blocked') setNote('Picture ready. Tap again to send it.')
      if (result === 'saved') setNote('Saved to downloads. Attach it from there.')
    } catch (e) {
      setReady(null)
      setNote('Couldn’t make the picture: ' + (e instanceof Error ? e.message : 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="st-mode st-share">
      {note && <span className="t-cap" role="status">{note}</span>}
      <Btn sm auto kind="secondary" icon="share" disabled={busy} onClick={() => void share()}>
        {busy ? 'Preparing…' : ready ? 'Send picture' : 'Share'}
      </Btn>
    </div>
  )
}
