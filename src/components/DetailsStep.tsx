import { useState } from 'react'
import { saveDetails } from '../lib/actions.ts'
import { DETAIL_MAX, NO_DETAILS, type GuestDetails } from '../lib/details.ts'
import { Btn, Group, Icon, ResultHead } from './ui.tsx'

/** The step after an Event check-in or an on-spot registration. Organisation and designation must be filled in; location and note are optional. */
export function DetailsStep({ partyId, name, heads, onFinish }: { partyId: string; name: string; heads: number; onFinish: () => void }) {
  const [d, setD] = useState<GuestDetails>(NO_DETAILS)
  const set = (k: keyof GuestDetails, v: string) => setD((x) => ({ ...x, [k]: v }))
  const [tried, setTried] = useState(false)
  const missing = { organisation: d.organisation.trim() === '', designation: d.designation.trim() === '' }
  const finish = () => {
    setTried(true)
    if (missing.organisation || missing.designation) return
    void saveDetails(partyId, d)
    onFinish()
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); finish() }}>
      <ResultHead kind="ok" icon="check-circle" label={'Checked in ' + heads} sub={name} />
      <p className="t-sub muted px5" style={{ margin: '0 0 12px' }}>Organisation and designation are required. Location and note are optional.</p>
      <Group>
        <label className="cell">
          <span style={{ width: 112, flex: 'none' }}>Location</span>
          <input value={d.location} onChange={(e) => set('location', e.target.value)} placeholder="City or area" maxLength={DETAIL_MAX.location} autoComplete="off" autoCapitalize="words" />
        </label>
        <label className={'cell' + (tried && missing.organisation ? ' err' : '')}>
          <span style={{ width: 112, flex: 'none' }}>Organisation</span>
          <input value={d.organisation} onChange={(e) => set('organisation', e.target.value)} placeholder="Where they work" maxLength={DETAIL_MAX.organisation} autoComplete="off" autoCapitalize="words" aria-invalid={tried && missing.organisation} />
        </label>
        <label className={'cell' + (tried && missing.designation ? ' err' : '')}>
          <span style={{ width: 112, flex: 'none' }}>Designation</span>
          <input value={d.designation} onChange={(e) => set('designation', e.target.value)} placeholder="Their role" maxLength={DETAIL_MAX.designation} autoComplete="off" autoCapitalize="words" aria-invalid={tried && missing.designation} />
        </label>
        <label className="cell stack" style={{ alignItems: 'stretch', gap: 6 }}>
          <span>Note</span>
          <textarea value={d.note} onChange={(e) => set('note', e.target.value)} placeholder="Anything else worth remembering" maxLength={DETAIL_MAX.note} rows={3} />
        </label>
      </Group>
      {tried && (missing.organisation || missing.designation) && (
        <div className="err-msg">
          <Icon name="alert" size="s" />
          Enter {missing.organisation && missing.designation ? 'the organisation and designation' : missing.organisation ? 'the organisation' : 'the designation'} to finish
        </div>
      )}
      <div className="btns">
        <Btn type="submit" icon="check">Finish</Btn>
      </div>
    </form>
  )
}
