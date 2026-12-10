import { useState } from 'react'
import { alumniStore } from '../lib/alumni.ts'
import { refreshAll } from '../lib/sync.ts'
import { ui } from '../lib/ui.ts'
import { Alert } from './ui.tsx'

type Step = { at: 'ask' } | { at: 'busy' } | { at: 'done' } | { at: 'failed'; error: string }

/** Opened by tapping the sync pill: asks first, so a stray tap while scanning does nothing. */
export function RefreshSheet() {
  const [step, setStep] = useState<Step>({ at: 'ask' })
  const { status, fetched } = alumniStore.use()
  const close = () => ui.set({ refresh: false })
  const run = () => {
    setStep({ at: 'busy' })
    refreshAll().then(
      () => setStep({ at: 'done' }),
      (e: unknown) => setStep({ at: 'failed', error: e instanceof Error ? e.message : 'The refresh failed' }),
    )
  }
  if (step.at === 'busy')
    return (
      <Alert
        title="Refreshing…"
        body={status === 'loading' ? 'Getting the alumni list' + (fetched ? ' · ' + fetched.toLocaleString('en-IN') + ' so far' : '') + '…' : 'Getting guests, scans and settings…'}
        onClose={close}
        actions={[{ label: 'Hide', onClick: close }]}
      />
    )
  if (step.at === 'done') return <Alert title="Everything is up to date" body="Guests, scans, settings and the alumni list were fetched again." onClose={close} actions={[{ label: 'OK', kind: 'bold', onClick: close }]} />
  if (step.at === 'failed')
    return <Alert title="Not everything was refreshed" body={step.error} onClose={close} actions={[{ label: 'Close', onClick: close }, { label: 'Try again', kind: 'bold', onClick: run }]} />
  return (
    <Alert
      title="Refresh all data?"
      body="Sends anything waiting, then downloads guests, scans, settings and the alumni list again. It needs signal."
      onClose={close}
      actions={[{ label: 'Cancel', onClick: close }, { label: 'Refresh', kind: 'bold', onClick: run }]}
    />
  )
}
