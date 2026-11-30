import { useState } from 'react'
import { backend } from '../backend/index.ts'
import { Banner, Btn, Group, Icon, Stepper } from '../components/ui.tsx'
import { useCampus } from '../lib/campus.ts'
import type { Counter } from '../lib/config.ts'
import { activeCounters, getCounters, KIND_OF_STAGE, setCounters, useCounters } from '../lib/counters.ts'
import { STAGE_LABEL, stagesOf } from '../lib/stage.ts'
import { Page } from '../components/layout.tsx'

const MAX = 20

/** Admin: how many counters each stage has. Counters above the number are switched off, never deleted, so old scans keep their names. */
export function CountersScreen() {
  const list = useCounters()
  const { securityStep } = useCampus()
  const stages = stagesOf(securityStep)
  const now = (kind: Counter['kind']) => activeCounters(list.filter((c) => c.kind === kind)).length
  const [n, setN] = useState<Record<string, number>>(() => Object.fromEntries(stages.map((s) => [s, now(KIND_OF_STAGE[s])])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const changed = stages.filter((s) => n[s] !== now(KIND_OF_STAGE[s]))

  const save = async () => {
    if (busy || !changed.length) return
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      for (const s of changed) {
        const kind = KIND_OF_STAGE[s]
        const fresh = await backend.setCounterCount(kind, n[s]!)
        setCounters([...getCounters().filter((c) => c.kind !== kind), ...fresh])
      }
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save. Check your signal and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page title="Counters">
      <Group header="Counters per stage" footer="Volunteers choose their counter from this list, and it sets their stage. Lowering a number switches the last counters off; their earlier scans keep the name.">
        {stages.map((s) => (
          <div className="cell" key={s}>
            <span className="grow">{STAGE_LABEL[s]}</span>
            <Stepper value={n[s]!} min={1} max={MAX} onChange={(v) => { setN({ ...n, [s]: v }); setSaved(false) }} label={STAGE_LABEL[s] + ' counters'} />
          </div>
        ))}
      </Group>
      {error && <div className="err-msg" style={{ marginTop: 12 }}><Icon name="alert" size="s" />{error}</div>}
      {saved && (
        <div style={{ marginTop: 12 }}>
          <Banner kind="info" icon="check-circle" title="Saved">
            Other phones pick up the new list within ten minutes. A volunteer already scanning at a counter that was switched off can finish; they choose again the next time they sign in.
          </Banner>
        </div>
      )}
      <div className="px stack g2" style={{ marginTop: 20 }}>
        <Btn disabled={busy || !changed.length} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Btn>
      </div>
    </Page>
  )
}
