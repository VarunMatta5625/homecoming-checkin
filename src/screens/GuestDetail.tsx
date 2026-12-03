import { useEffect, useState } from 'react'
import { backend } from '../backend/index.ts'
import { useNavigate, useParams } from 'react-router-dom'
import { CorrectionSheet } from '../components/CorrectionSheet.tsx'
import { Empty, Btn, Chip, Group, Icon, NavBar, ParkingChip } from '../components/ui.tsx'
import { AddToPartySheet } from '../components/AddToPartySheet.tsx'
import { WhatsAppPass } from '../components/WhatsAppPass.tsx'
import { useCampus } from '../lib/campus.ts'
import type { SavedDetails } from '../lib/details.ts'
import { counterLabel } from '../lib/counters.ts'
import { describeAll, describeKinds, STAGE_LABEL, stagesOf } from '../lib/stage.ts'
import { eventKinds, headsOf } from '../lib/state.ts'
import { fmtTime } from '../lib/format.ts'
import { usePartyView } from '../lib/hooks.ts'
import { prefs } from '../lib/prefs.ts'
import { hasRole, type Party, type ScanEvent } from '../lib/types.ts'
import type { IconName } from '../components/sprite.ts'

/** Admin only. The full number and email are fetched on tap, kept in this component only (never stored on the phone), and the server logs each lookup. */
function ContactGroup({ party }: { party: Party }) {
  const partyId = party.id
  const [state, setState] = useState<'idle' | 'loading' | 'none' | { mobile: string; email: string | null }>('idle')
  const [error, setError] = useState<string | null>(null)
  const show = async () => {
    setState('loading')
    setError(null)
    try {
      const c = await backend.getContact(partyId)
      setState(c ?? 'none')
    } catch (e) {
      setState('idle')
      setError(e instanceof Error ? e.message : 'Couldn’t load the contact. Check your signal and try again.')
    }
  }
  return (
    <>
      <Group header="Contact" style={{ marginTop: 16 }} footer="Only admins see this. Opening it is saved in the audit log. It needs signal and is never kept on this phone.">
        {typeof state === 'object' ? (
          <>
            <div className="cell"><Icon name="phone" size="m" style={{ color: 'var(--text2)' }} /><span className="grow">Mobile</span><a className="val" href={'tel:' + state.mobile.replace(/\s/g, '')}>{state.mobile}</a></div>
            <div className="cell"><Icon name="mail" size="m" style={{ color: 'var(--text2)' }} /><span className="grow">Email</span>{state.email ? <a className="val" href={'mailto:' + state.email}>{state.email}</a> : <span className="val muted">None</span>}</div>
          </>
        ) : state === 'none' ? (
          <div className="cell"><span className="t-sub muted">The server has no contact for this guest yet. A guest registered on a phone appears after that phone syncs.</span></div>
        ) : (
          <div className="px stack g2" style={{ padding: 16 }}>
            <Btn kind="secondary" icon="phone" disabled={state === 'loading'} onClick={() => void show()}>{state === 'loading' ? 'Loading…' : 'Show mobile and email'}</Btn>
          </div>
        )}
      </Group>
      {typeof state === 'object' && <div className="px" style={{ paddingTop: 12 }}><WhatsAppPass party={party} mobile={state.mobile} /></div>}
      {error && <div className="err-msg"><Icon name="alert" size="s" />{error}</div>}
    </>
  )
}

/** Admin only. What a volunteer noted about the guest at Event check-in. Shown when there is something and there is signal. */
function DetailsGroup({ partyId }: { partyId: string }) {
  const [d, setD] = useState<SavedDetails | null>(null)
  useEffect(() => {
    let on = true
    backend.getPartyDetails(partyId).then((x) => on && setD(x), () => {})
    return () => { on = false }
  }, [partyId])
  if (!d) return null
  const rows: [string, string][] = [['Location', d.location], ['Organisation', d.organisation], ['Designation', d.designation], ['Note', d.note]]
  return (
    <Group header="Noted at check-in" style={{ marginTop: 16 }} footer={(d.by ? 'Last saved by ' + d.by + ' · ' : 'Last saved ') + fmtTime(d.at) + '. Only admins see this.'}>
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <div key={k} className="cell"><span style={{ width: 112, flex: 'none' }}>{k}</span><span className="val" style={{ whiteSpace: 'normal', textAlign: 'right' }}>{v}</span></div>
      ))}
    </Group>
  )
}

function Timeline({ events, party }: { events: ScanEvent[]; party: Party }) {
  return (
    <div className="tl">
      {events.map((e) => {
        const isVoid = e.action === 'void'
        const icon: IconName = isVoid ? 'undo' : 'login'
        const title = (isVoid ? 'Undone · ' : '') + STAGE_LABEL[e.checkpoint] + (isVoid ? '' : ' · ' + (describeKinds(eventKinds(e, party)) || e.qty))
        return (
          <div key={e.id} className="tl-i">
            <span className="dotc" style={{ background: isVoid ? 'var(--warn-bg)' : 'var(--fill)', color: isVoid ? 'var(--warn-text)' : 'var(--text2)' }}><Icon name={icon} size="s" /></span>
            <div className="tx">
              <span className="t-head">{title}</span>
              <span className="t-sub muted">{fmtTime(e.clientAt)} · {counterLabel(e.counter)} · {e.actorName}{isVoid && e.reason ? ' · ' + e.reason.toLowerCase() : ''}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function GuestDetailScreen() {
  const { id } = useParams()
  const navigate = useNavigate()
  const view = usePartyView(id)
  const session = prefs.use().session
  const [correct, setCorrect] = useState(false)
  const [adding, setAdding] = useState(false)
  const { securityStep } = useCampus()
  if (view === undefined) return null
  const back = () => (history.length > 1 ? navigate(-1) : navigate('/search', { replace: true }))
  if (view === null)
    return (
      <main className="screen" style={{ paddingTop: 0 }}>
        <NavBar back="Back" onBack={back} title="Guest" />
        <Empty icon="help" title="Guest not found" body="This guest isn’t on this phone yet. It may still be syncing." />
      </main>
    )
  const { party, events, state } = view
  const sorted = events.slice().sort((a, b) => a.clientAt - b.clientAt)
  const admin = hasRole(session, 'admin')

  return (
    <main className="screen" style={{ paddingTop: 0 }}>
      <NavBar back="Back" onBack={back} title="Guest" />
      <div className="stack" style={{ padding: '16px 20px 14px', gap: 4 }}>
        <h1 className="gname">{party.leadName}</h1>
        <span className="gmeta">Batch of {party.batchYear} · {party.course} · {party.school}</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <Chip icon="users">{party.spouse === 'maybe' ? 'Party of up to ' + party.partySize : 'Party of ' + party.partySize}</Chip>
          {party.spouse === 'maybe' && <Chip icon="help">Spouse: Maybe</Chip>}
          <ParkingChip parking={party.parking} />
          <Chip icon="phone" className="mono">••••{party.mobileLast4}</Chip>
          {party.source === 'onspot' && <Chip kind="tint" icon="user-plus">On-spot</Chip>}
          {state.needsReview && <Chip kind="warn" icon="flag">Needs review</Chip>}
        </div>
      </div>

      <Group header="Through the event" footer={'Registered: ' + describeAll(state.registered)}>
        {stagesOf(securityStep).map((stage) => {
          const t = state.stages[stage]
          const here = headsOf(t)
          return (
            <div className="cell" key={stage}>
              <Icon name={here ? 'check-circle' : 'clock'} size="m" style={{ color: here ? 'var(--ok-text)' : 'var(--text2)' }} />
              <div className="stack grow" style={{ minWidth: 0 }}>
                <span>{STAGE_LABEL[stage]}</span>
                <span className="t-sub muted">{here ? describeKinds(t) + (t.firstAt ? ' · ' + fmtTime(t.firstAt) : '') + ' · ' + counterLabel(t.firstCounter ?? '') + (t.firstBy ? ' · ' + t.firstBy : '') : 'Not yet'}</span>
              </div>
            </div>
          )
        })}
      </Group>
      {sorted.length > 1 && <div style={{ marginTop: 12 }}><Timeline events={sorted} party={party} /></div>}

      {admin && <ContactGroup key={party.id} party={party} />}
      {admin && <DetailsGroup key={'d' + party.id} partyId={party.id} />}

      {admin ? (
        <div className="px" style={{ paddingTop: 16 }}>
          <Btn kind="secondary" icon="wrench" onClick={() => setCorrect(true)}>Correct record</Btn>
          <div style={{ height: 8 }} />
          <Btn kind="secondary" icon="user-plus" onClick={() => setAdding(true)}>Add to party</Btn>
        </div>
      ) : (
        <div className="note" style={{ marginTop: 16 }}>
          <Icon name="info" size="m" style={{ color: 'var(--text2)' }} />
          <span>Something wrong? Ask an admin to correct it.</span>
        </div>
      )}
      {adding && <AddToPartySheet party={party} onClose={() => setAdding(false)} onDone={() => setAdding(false)} />}
      {correct && <CorrectionSheet partyId={party.id} onClose={() => setCorrect(false)} />}
    </main>
  )
}
