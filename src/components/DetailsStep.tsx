import { useState } from 'react'
import { saveDetails } from '../lib/actions.ts'
import { DETAIL_MAX, NO_DETAILS, type GuestDetails } from '../lib/details.ts'
import { Btn, Group, ResultHead } from './ui.tsx'

/** The step after an Event check-in: a few optional notes about the guest. Finish works with every field empty. */
export function DetailsStep({ partyId, name, heads, onFinish }: { partyId: string; name: string; heads: number; onFinish: () => void }) {
  const [d, setD] = useState<GuestDetails>(NO_DETAILS)
  const set = (k: keyof GuestDetails, v: string) => setD((x) => ({ ...x, [k]: v }))
  const finish = () => {
    void saveDetails(partyId, d)
    onFinish()
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); finish() }}>
      <ResultHead kind="ok" icon="check-circle" label={'Checked in ' + heads} sub={name} />
      <p className="t-sub muted px5" style={{ margin: '0 0 12px' }}>Add what you learn from the guest. All of it is optional.</p>
      <Group>
        <label className="cell">
          <span style={{ width: 112, flex: 'none' }}>Location</span>
          <input value={d.location} onChange={(e) => set('location', e.target.value)} placeholder="City or area" maxLength={DETAIL_MAX.location} autoComplete="off" autoCapitalize="words" />
        </label>
        <label className="cell">
          <span style={{ width: 112, flex: 'none' }}>Organisation</span>
          <input value={d.organisation} onChange={(e) => set('organisation', e.target.value)} placeholder="Where they work" maxLength={DETAIL_MAX.organisation} autoComplete="off" autoCapitalize="words" />
        </label>
        <label className="cell">
          <span style={{ width: 112, flex: 'none' }}>Designation</span>
          <input value={d.designation} onChange={(e) => set('designation', e.target.value)} placeholder="Their role" maxLength={DETAIL_MAX.designation} autoComplete="off" autoCapitalize="words" />
        </label>
        <label className="cell stack" style={{ alignItems: 'stretch', gap: 6 }}>
          <span>Note</span>
          <textarea value={d.note} onChange={(e) => set('note', e.target.value)} placeholder="Anything else worth remembering" maxLength={DETAIL_MAX.note} rows={3} />
        </label>
      </Group>
      <div className="btns">
        <Btn type="submit" icon="check">Finish</Btn>
      </div>
    </form>
  )
}
