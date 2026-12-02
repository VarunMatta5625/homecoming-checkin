import { useEffect, useRef, useState } from 'react'
import { Page } from '../components/layout.tsx'
import { Banner, Btn, Group, Icon } from '../components/ui.tsx'
import { counterLabel, useStage } from '../lib/counters.ts'
import { useCampus } from '../lib/campus.ts'
import { plural } from '../lib/format.ts'
import { prefs } from '../lib/prefs.ts'
import { scanPass, simulationGuests, verdictOf, SIM_COUNT, type SimResult, type SimState, type Verdict } from '../lib/simulate.ts'
import { STAGE_LABEL } from '../lib/stage.ts'
import { kickSync } from '../lib/sync.ts'
import type { Party } from '../lib/types.ts'

const GAP_MS = 700
const SETTLE_MS = 30_000
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Row = { party: Party; state: SimState; note: string; eventId?: string; verdict?: Verdict }

const LABEL: Record<SimState, string> = { waiting: 'Waiting', scanning: 'Scanning…', in: 'Checked in', already: 'Already in', blocked: 'Blocked', failed: 'Failed' }
const TONE: Record<SimState, string | undefined> = { waiting: undefined, scanning: undefined, in: 'var(--text)', already: undefined, blocked: 'var(--warn-text)', failed: 'var(--bad-text)' }

/** Dev only. Scans the test guest list one pass after another, at this phone's counter, through the real check-in path and the real sync. */
export function SimulateScreen() {
  const stage = useStage()
  const { name } = useCampus()
  const counter = prefs.use().counter
  const [rows, setRows] = useState<Row[]>([])
  const [running, setRunning] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'syncing' | 'done'>('idle')
  const stop = useRef(false)

  useEffect(() => {
    void simulationGuests().then((g) => setRows(g.map((party) => ({ party, state: 'waiting', note: '' }))))
    return () => {
      stop.current = true
    }
  }, [])

  const patch = (i: number, r: Partial<Row>) => setRows((all) => all.map((x, j) => (j === i ? { ...x, ...r } : x)))

  const run = async () => {
    stop.current = false
    setRunning(true)
    setPhase('scanning')
    const ids: [number, string][] = []
    for (let i = 0; i < rows.length && !stop.current; i++) {
      patch(i, { state: 'scanning', note: '' })
      const r: SimResult = await scanPass(rows[i]!.party, stage)
      patch(i, r)
      if (r.eventId) ids.push([i, r.eventId])
      await wait(GAP_MS)
    }
    // Then wait for the server's answer to each scan: accepted, or refused with its reason.
    setPhase('syncing')
    kickSync()
    const until = Date.now() + SETTLE_MS
    for (;;) {
      let open = 0
      for (const [i, id] of ids) {
        const v = await verdictOf(id)
        if (v === 'waiting') open++
        patch(i, { verdict: v })
      }
      if (!open || Date.now() > until) break
      kickSync()
      await wait(1000)
    }
    setRunning(false)
    setPhase('done')
  }

  const count = (s: SimState) => rows.filter((r) => r.state === s).length
  const sent = rows.filter((r) => r.verdict === 'synced').length
  const refused = rows.filter((r) => typeof r.verdict === 'object').length
  const waiting = rows.filter((r) => r.verdict === 'waiting').length

  return (
    <Page title="Scan simulator">
      <Banner kind="warn" icon="alert" title="These are real check-ins">
        Each pass is scanned here, sent to {name}’s database and counted in Stats. Undo them afterwards with Account, Flush all check-ins.
      </Banner>
      <Group header="This run" style={{ marginTop: 16 }} footer={'Scans at this phone’s counter, so switch counter in Account to try another stage. A pass that has not cleared the stage before is blocked, as at the door.'}>
        <div className="cell"><span className="grow">Counter</span><span className="val">{counter ? counterLabel(counter) : 'Not set'}</span></div>
        <div className="cell"><span className="grow">Stage</span><span className="val">{STAGE_LABEL[stage]}</span></div>
        <div className="cell"><span className="grow">Passes</span><span className="val num">{rows.length} of {SIM_COUNT}</span></div>
      </Group>

      <div className="px stack g2" style={{ marginTop: 16 }}>
        {running ? <Btn kind="destructive" onClick={() => { stop.current = true }}>Stop</Btn> : <Btn disabled={!rows.length} onClick={() => void run()}>{phase === 'done' ? 'Scan them again' : 'Scan ' + plural(rows.length, 'pass', 'passes') + ' one by one'}</Btn>}
      </div>

      {phase !== 'idle' && (
        <div className="gh-f" style={{ marginTop: 12 }}>
          {count('in')} checked in · {count('already')} already in · {count('blocked')} blocked · {count('failed')} failed
          {phase !== 'scanning' && ' · server: ' + sent + ' accepted, ' + refused + ' refused' + (waiting ? ', ' + waiting + ' still waiting' : '')}
          {phase === 'syncing' && ' …'}
        </div>
      )}

      <Group header="Passes" style={{ marginTop: 16 }}>
        {rows.map(({ party, state, note, verdict }) => (
          <div className="cell" key={party.id}>
            <div className="grow stack">
              <span>{party.leadName}</span>
              <span className="t-sub muted">{party.passCode}{note ? ' · ' + note : ''}</span>
              {typeof verdict === 'object' && <span className="t-sub" style={{ color: 'var(--bad-text)' }}>Server refused: {verdict.refused}</span>}
            </div>
            <span className="val" style={{ color: TONE[state] }}>
              {verdict === 'synced' && <Icon name="check-circle" size="s" />} {LABEL[state]}
            </span>
          </div>
        ))}
        {!rows.length && <div className="cell muted">No guest-list passes on this phone yet.</div>}
      </Group>
    </Page>
  )
}
