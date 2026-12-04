import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ActionToast } from '../components/ActionToast.tsx'
import { matchesQuery } from '../lib/search.ts'
import { Screen } from '../components/layout.tsx'
import { ResultFlow, type Flow } from '../components/ResultFlow.tsx'
import { Btn, Chip, Icon, Sheet, Switch } from '../components/ui.tsx'
import { Wheel } from '../components/Wheel.tsx'
import { schoolShort } from '../lib/config.ts'
import { plural } from '../lib/format.ts'
import { useRoster } from '../lib/hooks.ts'
import { useRegistration, useStage } from '../lib/counters.ts'
import { prefs } from '../lib/prefs.ts'
import { isViewer } from '../lib/types.ts'
import { AlumniList } from './AlumniList.tsx'
import { STAGE_LABEL, STAGE_STATE } from '../lib/stage.ts'
import type { PartyState } from '../lib/state.ts'
import type { Checkpoint } from '../lib/types.ts'

const LIMIT = 60

function rowChip(s: PartyState, stage: Checkpoint) {
  return s.stages[stage].heads > 0 ? { kind: 'ok' as const, icon: 'login' as const, label: STAGE_STATE[stage].done } : { kind: 'neutral' as const, icon: 'clock' as const, label: STAGE_STATE[stage].todo }
}

/** Registrations by default; the switch under the sync pill shows the campus alumni directory instead. Staff only have the directory. */
export function SearchScreen() {
  const viewer = isViewer(prefs.use().session)
  const [alumni, setAlumni] = useState(false)
  return (
    <Screen>
      <div className="search-head">
        <h1 className="lt">{viewer ? 'Alumni' : 'Search'}</h1>
        {!viewer && (
          <div className="search-mode">
            <span aria-hidden="true">Alumni list</span>
            <Switch on={alumni} onChange={setAlumni} label="Show the alumni list" />
          </div>
        )}
      </div>
      {viewer || alumni ? <AlumniList /> : <Registrations />}
    </Screen>
  )
}

function Registrations() {
  const roster = useRoster()
  const stage = useStage()
  const registration = useRegistration()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [batch, setBatch] = useState<number | null>(null)
  const [notIn, setNotIn] = useState(false)
  const [wheel, setWheel] = useState(false)
  const [flow, setFlow] = useState<Flow | null>(null)

  const years = useMemo(() => [...new Set((roster?.parties ?? []).map((p) => p.batchYear))].sort((a, b) => a - b), [roster])

  const results = useMemo(() => {
    if (!roster) return []
    return roster.parties
      .filter((p) => matchesQuery(p, q) && (batch === null || p.batchYear === batch))
      .filter((p) => !notIn || roster.states.get(p.id)!.stages[stage].heads === 0)
      .sort((a, b) => a.nameLc.localeCompare(b.nameLc))
  }, [roster, q, batch, notIn, stage])

  const filtered = q.trim() !== '' || batch !== null || notIn
  const shown = results.slice(0, LIMIT)

  return (
    <>
      <div className="px" style={{ paddingBottom: 12 }}>
        <label className="search">
          <Icon name="search" size="m" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Guest name or pass code" aria-label="Search by guest name or pass code" autoCapitalize="words" autoCorrect="off" enterKeyHint="search" />
        </label>
      </div>
      <div className="fchips scroll-x" style={{ paddingBottom: 14 }}>
        <button type="button" className={'fchip' + (batch !== null ? ' on' : '')} aria-haspopup="dialog" onClick={() => setWheel(true)}>
          {batch !== null ? 'Batch ' + batch : 'Batch year'}
          <Icon name="chev-d" size="s" />
        </button>
        <button type="button" className={'fchip' + (notIn ? ' on' : '')} aria-pressed={notIn} onClick={() => setNotIn(!notIn)}>
          {STAGE_STATE[stage].todo}
        </button>
      </div>

      {roster && results.length > 0 && (
        <>
          <div className="gh-h">
            {plural(results.length, 'guest')} · tap to open
          </div>
          <div className="group">
            {shown.map((p) => {
              const c = rowChip(roster.states.get(p.id)!, stage)
              return (
                <button key={p.id} type="button" className="rrow" onClick={() => setFlow({ kind: 'guest', partyId: p.id, method: 'search' })}>
                  <div className="grow stack" style={{ gap: 2 }}>
                    <span className="nm">{p.leadName}</span>
                    <span className="meta ellipsis">
                      {p.batchYear} · {schoolShort(p.school)} · <span className="mono">••••{p.mobileLast4}</span>
                    </span>
                  </div>
                  <Chip kind={c.kind} icon={c.icon}>{c.label}</Chip>
                  <Icon name="chev-r" size="s" className="chev" style={{ color: 'var(--text2)', opacity: 0.7 }} />
                </button>
              )
            })}
          </div>
          <div className="gh-f">
            {results.length > LIMIT ? 'Showing the first ' + LIMIT + '. Type more of the name to narrow it down. ' : ''}Only the last 4 digits of a mobile number are shown. Ask the guest to confirm them.
          </div>
        </>
      )}

      {roster && results.length === 0 && (
        <div className="empty" style={{ paddingTop: 48 }}>
          <h2 style={{ fontSize: 22, lineHeight: '28px' }}>
            {q.trim() ? 'No one matches “' + q.trim() + '”' : 'No one matches these filters'}
          </h2>
          <p className="t-body muted">
            {batch !== null ? 'in the batch of ' + batch + '. ' : ''}Check the spelling, or ask the guest for their batch year.
          </p>
          <div className="stack g2" style={{ width: '100%', marginTop: 12 }}>
            {filtered && (
              <Btn kind="secondary" onClick={() => { setBatch(null); setNotIn(false); setQ('') }}>
                Clear filters
              </Btn>
            )}
            {registration.allowed ? <Btn icon="user-plus" onClick={() => navigate('/register', { replace: true })}>Register on the spot</Btn> : <span className="t-sub muted">New guests register at {STAGE_LABEL[registration.at]}.</span>}
          </div>
        </div>
      )}

      <ActionToast hidden={!!flow || wheel} />
      {flow && <ResultFlow flow={flow} onClose={() => setFlow(null)} />}
      {wheel && (
        <BatchSheet
          years={years}
          current={batch}
          count={(y) => (roster ? roster.parties.filter((p) => p.batchYear === y && matchesQuery(p, q)).length : 0)}
          onClose={() => setWheel(false)}
          onPick={(y) => { setBatch(y); setWheel(false) }}
        />
      )}
    </>
  )
}

function BatchSheet({ years, current, count, onPick, onClose }: { years: number[]; current: number | null; count: (y: number) => number; onPick: (y: number | null) => void; onClose: () => void }) {
  const items = ['Any batch year', ...years.map(String)]
  const [i, setI] = useState(current === null ? 0 : Math.max(0, years.indexOf(current) + 1))
  const year = i === 0 ? null : years[i - 1]!
  return (
    <Sheet title="Batch year" onClose={onClose}>
      <Wheel items={items} index={i} onChange={setI} label="Batch year" />
      <div className="px">
        <Btn onClick={() => onPick(year)}>{year === null ? 'Show all batches' : 'Show ' + plural(count(year), 'guest') + ' from ' + year}</Btn>
      </div>
    </Sheet>
  )
}
