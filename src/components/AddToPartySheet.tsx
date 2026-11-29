import { useState } from 'react'
import { raiseParty } from '../lib/actions.ts'
import { REASONS_RAISE } from '../lib/config.ts'
import type { Party } from '../lib/types.ts'
import { Btn, Group, Icon, Sheet, Stepper } from './ui.tsx'

/** Admin only: more spouses or kids than the guest list says. Always with a reason; the server records who and why. */
export function AddToPartySheet({ party, onClose, onDone }: { party: Party; onClose: () => void; onDone: () => void }) {
  const [spouse, setSpouse] = useState(0)
  const [kids, setKids] = useState(0)
  const [reason, setReason] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!reason || busy || spouse + kids === 0) return
    setBusy(true)
    setError(null)
    try {
      await raiseParty(party.id, spouse, kids, reason)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save. Check your signal and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="Add to party" onClose={onClose}>
      <div className="px5 stack" style={{ gap: 2 }}>
        <span className="t-head">{party.leadName}</span>
        <span className="t-sub muted">Registered: {party.partySize}</span>
      </div>
      <Group>
        <div className="cell"><span className="grow">Spouse</span><Stepper value={spouse} min={0} max={5 - party.extraSpouse} onChange={setSpouse} label="Spouses to add" /></div>
        <div className="cell"><span className="grow">Kids</span><Stepper value={kids} min={0} max={10 - party.extraKids} onChange={setKids} label="Kids to add" /></div>
      </Group>
      <Group header="Why? · required">
        <div role="radiogroup" aria-label="Reason">
          {REASONS_RAISE.map((r) => (
            <button key={r} type="button" className="cell" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}>
              <span className="grow">{r}</span>
              <span className={'radio' + (reason === r ? ' on' : '')}>{reason === r && <Icon name="check" size="s" />}</span>
            </button>
          ))}
        </div>
      </Group>
      {error && <div className="err-msg"><Icon name="alert" size="s" />{error}</div>}
      <div className="px">
        <Btn icon="user-plus" disabled={!reason || busy || spouse + kids === 0} onClick={() => void save()}>{busy ? 'Saving…' : 'Add ' + (spouse + kids || '')}</Btn>
      </div>
    </Sheet>
  )
}
