import { useState } from 'react'
import { REASONS_CORRECT } from '../lib/config.ts'
import { useCampus } from '../lib/campus.ts'
import { useRegistration } from '../lib/counters.ts'
import { fmtTime, roleLabel } from '../lib/format.ts'
import { STAGE_LABEL, STAGE_STATE, stagesOf } from '../lib/stage.ts'
import { resetEntry } from '../lib/actions.ts'
import { usePartyView } from '../lib/hooks.ts'
import { prefs } from '../lib/prefs.ts'
import { Btn, ChipPick, Group, Kv, ResultHead, Sheet } from './ui.tsx'

/** Admin only. A reset is a void event with a required reason, written to the audit log by the server. */
export function CorrectionSheet({ partyId, onClose }: { partyId: string; onClose: () => void }) {
  const view = usePartyView(partyId)
  const session = prefs.use().session
  const [reason, setReason] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ reason: string; at: number; cleared: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const { securityStep } = useCampus()
  const first = useRegistration().at
  if (!view) return null
  const { party, state } = view
  // The stages this party has been through. A reset clears all of them, latest first.
  const done = stagesOf(securityStep).filter((cp) => state.stages[cp].heads > 0)
  const last = done[done.length - 1]

  const apply = async () => {
    if (!reason || busy) return
    setBusy(true)
    try {
      await resetEntry(party.id, reason)
      setSaved({ reason, at: Date.now(), cleared: done.map((cp) => STAGE_LABEL[cp]).join(', ') })
    } finally {
      setBusy(false)
    }
  }

  if (saved)
    return (
      <Sheet title="Saved" onClose={onClose}>
        <ResultHead kind="ok" icon="check-circle" label="Correction saved" sub={party.leadName + ' · ' + saved.cleared + ' cleared'} />
        <div className="group">
          <Kv k="Now" v={STAGE_STATE[first].todo} />
          <Kv k="Reason" v={saved.reason} />
          <Kv k="Logged as" v={(session?.name ?? 'You') + ' · ' + fmtTime(saved.at)} />
        </div>
        <div className="px">
          <Btn onClick={onClose}>Done</Btn>
        </div>
      </Sheet>
    )

  return (
    <Sheet title="Correct record" onClose={onClose}>
      <div className="px5 stack" style={{ gap: 2 }}>
        <span className="t-title" style={{ fontWeight: 700 }}>{party.leadName}</span>
        <span className="t-sub muted">
          Batch of {party.batchYear} · Party of {state.entitled}
          {last ? ' · ' + STAGE_STATE[last].done + (state.stages[last].firstAt ? ' ' + fmtTime(state.stages[last].firstAt) : '') : ' · ' + STAGE_STATE[first].todo}
        </span>
      </div>
      <p className="t-sub px5" style={{ margin: 0 }}>
        {last ? 'This clears ' + done.map((cp) => STAGE_LABEL[cp]).join(', ') + '. The party will need to check in again from ' + STAGE_LABEL[first] + '. Earlier records stay in the log.' : 'This party has not been checked in anywhere.'}
      </p>
      <Group header="Reason · required">
        <ChipPick options={REASONS_CORRECT} value={reason} onChange={setReason} />
      </Group>
      <div className="px">
        <Btn kind="destructive-fill" icon="wrench" disabled={!reason || busy || !last} onClick={apply}>
          Reset check-ins
        </Btn>
      </div>
      <div className="t-cap muted px5 center">
        Logged as {session?.name} · {session && roleLabel(session.role)}. Corrections are saved to the audit log.
      </div>
    </Sheet>
  )
}
