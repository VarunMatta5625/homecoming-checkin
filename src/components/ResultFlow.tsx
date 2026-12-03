import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { REASONS_RAISE, UNDO_WINDOW_S } from '../lib/config.ts'
import { useCampus } from '../lib/campus.ts'
import { counterLabel, useRegistration, useStage } from '../lib/counters.ts'
import { ago, firstName, fmtTime, vibrate } from '../lib/format.ts'
import { checkIn, shortName } from '../lib/actions.ts'
import { usePartyView, useNow, useSyncStatus } from '../lib/hooks.ts'
import { leaveLayers } from '../lib/layers.ts'
import { prefs } from '../lib/prefs.ts'
import { aboveList, allowance, type Allowance, checkInView, describeAll, describeKinds, doorLimitOf, STAGE_LABEL } from '../lib/stage.ts'
import { headsOf, liveEvents, NO_ONE, type Kinds } from '../lib/state.ts'
import { checkOnline, syncWhileOpen } from '../lib/sync.ts'
import { ui } from '../lib/ui.ts'
import { hasRole, type Method, type Party } from '../lib/types.ts'
import { AddToPartySheet } from './AddToPartySheet.tsx'
import { DetailsStep } from './DetailsStep.tsx'
import { Btn, Group, RadioList, ResultHead, Sheet, Stepper, Switch } from './ui.tsx'

export type Flow = { kind: 'guest'; partyId: string; method: Method; scan?: string } | { kind: 'unrec' } | { kind: 'notfound'; code?: string }

/**
 * One line of "who is checking in". Always shown, so a guest with no kids reads "Kids 0". A switch when at most one can
 * come (unless stepper is set), a stepper when more can, and a plain 0 when nobody can.
 */
function WhoRow({ label, note, max, value, onChange, stepper }: { label: string; note?: string; max: number; value: number; onChange: (n: number) => void; stepper?: boolean }) {
  return (
    <div className="cell">
      <div className="grow stack">
        <span>{label}</span>
        {note && <span className="t-sub muted">{note}</span>}
      </div>
      {max <= 0 ? <span className="muted" aria-label={label + ': 0'}>0</span> : max === 1 && !stepper ? <Switch on={value > 0} onChange={(on) => onChange(on ? 1 : 0)} label={label} /> : <Stepper value={value} min={0} max={max} onChange={onChange} label={label} />}
    </div>
  )
}

/** What to say under Spouse. At the first stage a guest with no spouse on the list can still bring one. */
const spouseNote = (a: Allowance, onList: Party['spouse'], picked: number) =>
  a.before
    ? a.cap.spouse === 0 ? 'Not on the list' : a.left.spouse === 0 ? 'Already in' : onList === 'maybe' ? 'Maybe' : undefined
    : a.registered.spouse === 0 ? (picked > 0 ? 'Not on the list · above the list' : 'Not on the list') : a.left.spouse === 0 ? 'Already in' : onList === 'maybe' ? 'Maybe' : undefined

const clamp = (k: Kinds, max: Kinds): Kinds => ({ alumnus: Math.min(k.alumnus, max.alumnus), spouse: Math.min(k.spouse, max.spouse), kids: Math.min(k.kids, max.kids), parents: Math.min(k.parents, max.parents) })

/** The scan result sheet. One Sheet instance for every state, so it never re-animates or re-pushes history. */
export function ResultFlow({ flow, onClose, onEnterCode }: { flow: Flow; onClose: () => void; onEnterCode?: () => void }) {
  const navigate = useNavigate()
  const { session, rosterAt } = prefs.use()
  const view = usePartyView(flow.kind === 'guest' ? flow.partyId : null)
  const stage = useStage()
  const registration = useRegistration()
  const { securityStep, passPrefix } = useCampus()
  const [picked, setPicked] = useState<Kinds | null>(null)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState<'idle' | 'busy' | 'still'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  /** First stage, everyone expected is in: the volunteer chose to add more kids or parents. */
  const [more, setMore] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  /** Event check-in just saved: the optional notes step is showing. */
  const [collect, setCollect] = useState<{ heads: number } | null>(null)
  /** This sheet saved a check-in itself, so "Everyone is in" is its own result and not a pass scanned again. */
  const [savedHere, setSavedHere] = useState(false)
  /** The Security scan this sheet reported. If it was the third, the server's check-in has the same id. */
  const scan = flow.kind === 'guest' ? flow.scan : undefined
  const { online } = useSyncStatus()
  const now = useNow(1000)
  const isAdmin = hasRole(session, 'admin')

  const a = view ? allowance(view.state, stage, securityStep, doorLimitOf(session)) : null
  const mode = a ? (more && !a.before ? 'ready' : checkInView(a)) : null

  let kind: 'ready' | 'done' | 'blocked' | 'unrec' | 'notfound' | null = null
  if (flow.kind === 'unrec') kind = 'unrec'
  else if (flow.kind === 'notfound' || view === null) kind = 'notfound'
  else if (view) kind = mode

  const byScan = view?.events.find((e) => e.id === scan)
  const again = kind === 'done' && !savedHere && !byScan

  // The server's answer to a scan arrives like any other phone's work: look for it while the sheet is open.
  useEffect(() => (scan ? syncWhileOpen(1500) : undefined), [scan])
  useEffect(() => {
    if (byScan && view) ui.set({ last: { eventId: byScan.id, partyId: byScan.partyId, title: 'Checked in ' + byScan.qty + ' · ' + shortName(view.party.leadName), sub: STAGE_LABEL.security, until: byScan.clientAt + UNDO_WINDOW_S * 1000 } })
  }, [byScan?.id])

  useEffect(() => {
    if (again || kind === 'blocked' || kind === 'unrec') vibrate('warn')
    else if (kind === 'ready' || kind === 'done') vibrate('ok')
  }, [kind, again])

  if (!kind) return null
  const party = view?.party
  const go = (to: string) => leaveLayers(() => navigate(to))
  const label = STAGE_LABEL[stage]
  const before = a?.before ? STAGE_LABEL[a.before] : null

  const who = a ? clamp(picked ?? (more ? NO_ONE : a.due), a.left) : NO_ONE
  const heads = headsOf(who)
  const above = a ? aboveList(a, who) : false
  const needReason = above && !isAdmin

  const doCheckIn = async () => {
    if (!party || !a || busy || !heads || (needReason && !reason)) return
    setBusy(true)
    setSavedHere(true)
    setError(null)
    try {
      const event = await checkIn(party.id, who, flow.kind === 'guest' ? flow.method : 'search', stage, needReason ? reason ?? undefined : undefined)
      const rest = headsOf(a.due) - heads
      ui.set({ last: { eventId: event.id, partyId: party.id, title: 'Checked in ' + heads + ' · ' + shortName(party.leadName), sub: label + (rest > 0 ? ' · ' + rest + ' still to come' : ''), until: event.clientAt + UNDO_WINDOW_S * 1000 } })
      if (stage === 'entry') setCollect({ heads })
      else onClose()
    } catch (e) {
      setSavedHere(false)
      setError(e instanceof Error ? e.message : 'Couldn’t save')
    } finally {
      setBusy(false)
    }
  }

  /** Fetch fresh data from the server, then look again. */
  const checkAgain = async () => {
    setChecking('busy')
    await checkOnline()
    setChecking('still')
  }

  const guest = party && (
    <div className="px5 stack" style={{ gap: 4 }}>
      <h3 className="gname">{party.leadName}</h3>
      <span className="gmeta">Batch of {party.batchYear} · {party.course}</span>
      <span className="gmeta">{party.school}</span>
    </div>
  )

  const waiting = a && before && headsOf(a.waiting) > 0 ? (
    <span className="t-sub muted px5">Not through {before} yet: {describeKinds(a.waiting)}</span>
  ) : null

  const last = view ? liveEvents(view.events, stage).sort((x, y) => y.clientAt - x.clientAt)[0] : undefined

  const details = party && (
    <button type="button" className="navbtn" onClick={() => go('/guest/' + party.id)}>
      Details
    </button>
  )

  return (
    <Sheet title={kind === 'notfound' ? 'Not found' : label} onClose={onClose} action={collect ? undefined : details}>
      {collect && party && <DetailsStep partyId={party.id} name={party.leadName} heads={collect.heads} onFinish={onClose} />}
      {!collect && kind === 'ready' && party && a && (
        <>
          <ResultHead kind="ok" icon="check-circle" label="Valid" />
          {guest}
          <div className="group">
            <WhoRow label="Alumnus" note={a.left.alumnus === 0 ? 'Already in' : undefined} max={a.left.alumnus} value={who.alumnus} onChange={(n) => setPicked({ ...who, alumnus: n })} />
            <WhoRow label="Spouse" stepper={!a.before && a.registered.spouse === 0} note={spouseNote(a, party.spouse, who.spouse)} max={a.left.spouse} value={who.spouse} onChange={(n) => setPicked({ ...who, spouse: n })} />
            <WhoRow label="Kids" stepper note={a.before ? undefined : who.kids > 0 && a.counted.kids + who.kids > a.registered.kids ? 'On the list: ' + a.registered.kids + ' · above the list' : 'On the list: ' + a.registered.kids} max={a.left.kids} value={who.kids} onChange={(n) => setPicked({ ...who, kids: n })} />
            <WhoRow label="Parents" stepper note={a.before ? undefined : 'On the list: ' + a.registered.parents} max={a.left.parents} value={who.parents} onChange={(n) => setPicked({ ...who, parents: n })} />
          </div>
          {needReason && (
            <Group header="Why more than the list? · required">
              <RadioList label="Reason" options={REASONS_RAISE} value={reason} onChange={setReason} />
            </Group>
          )}
          {scan && headsOf(a.counted) === 0 && <span className="t-sub muted px5">{online ? 'Not checked in yet. The 3rd scan, from any phone, checks in everyone.' : 'No signal: this scan counts only after this phone syncs. Use Check in.'}</span>}
          {headsOf(a.counted) > 0 && <span className="t-sub muted px5">Already in: {describeKinds(a.counted)}</span>}
          {waiting}
          {error && <div className="err-msg"><span>{error}</span></div>}
          <div className="btns">
            <Btn icon="login" onClick={() => void doCheckIn()} disabled={busy || !heads || (needReason && !reason)}>Check in {heads || ''}</Btn>
            <Btn kind="plain" onClick={onClose}>Not now</Btn>
          </div>
        </>
      )}

      {!collect && kind === 'done' && party && a && (
        <>
          <ResultHead kind={again ? 'alarm' : 'ok'} icon="check-circle" label="Everyone is in" />
          {guest}
          {byScan && <span className="t-sub muted px5">Checked in on the 3rd scan.</span>}
          {last && <span className="t-sub muted px5">{fmtTime(last.clientAt)} · {ago(last.clientAt, now)} · {counterLabel(last.counter)} · {last.actorId === session?.actorId ? 'You' : last.actorName}</span>}
          {!a.before && <span className="t-sub muted px5">In: {describeAll(a.counted)}</span>}
          {waiting}
          {!a.before && headsOf(a.left) === 0 && !isAdmin && <span className="t-sub muted px5">That is the most a volunteer can add. Ask an admin for more.</span>}
          <div className="btns">
            <Btn icon="scan" onClick={onClose}>Scan next</Btn>
            {!a.before && headsOf(a.left) > 0 && <Btn kind="secondary" icon="user-plus" onClick={() => { setMore(true); setPicked(null); setReason(null) }}>Add spouse, kids or parents</Btn>}
            {!a.before && isAdmin && <Btn kind="secondary" icon="user-plus" onClick={() => setAdding(true)}>Add to party</Btn>}
          </div>
        </>
      )}

      {!collect && kind === 'blocked' && party && (
        <>
          <ResultHead kind="bad" icon="x-circle" label={'Not through ' + (before ?? label) + ' yet'} sub={firstName(party.leadName) + ' · ' + label} />
          {guest}
          {checking === 'still' && <span className="t-sub muted px5">Still not through {before}.</span>}
          <div className="btns">
            <Btn icon="refresh" onClick={() => void checkAgain()} disabled={checking === 'busy'}>{checking === 'busy' ? 'Checking…' : 'Check again'}</Btn>
            <Btn kind="plain" onClick={onClose}>Not now</Btn>
          </div>
        </>
      )}

      {!collect && kind === 'unrec' && (
        <>
          <ResultHead kind="bad" icon="alert" label="Not a Homecoming pass" sub="Unrecognised QR code" />
          <p className="t-body px5" style={{ margin: 0 }}>This QR isn’t one of ours. It may be a payment or website code. Ask the guest to open their Homecoming pass.</p>
          <div className="t-sub muted px5">Homecoming passes have a code like {passPrefix}-7K4Q2 printed under the QR.</div>
          <div className="btns">
            <Btn icon="scan" onClick={onClose}>Scan again</Btn>
            <Btn kind="secondary" icon="keyboard" onClick={onEnterCode}>Enter code instead</Btn>
          </div>
        </>
      )}

      {!collect && kind === 'notfound' && (
        <>
          <ResultHead kind="deep" icon="help" label="Pass not found" sub={flow.kind === 'notfound' && flow.code ? 'Code ' + flow.code : 'Unknown pass'} />
          <p className="t-body px5" style={{ margin: 0 }}>
            This code isn’t in the guest list on this phone. {rosterAt ? 'The list was last updated at ' + fmtTime(rosterAt) + '.' : ''} If the pass is new, search by name or wait for sync.{registration.allowed ? '' : ' New guests register at ' + STAGE_LABEL[registration.at] + '.'}
          </p>
          <div className="btns">
            <Btn icon="search" onClick={() => go('/search')}>Search by name</Btn>
            {registration.allowed && <Btn kind="secondary" icon="user-plus" onClick={() => go('/register')}>Register on the spot</Btn>}
            <Btn kind="plain" onClick={onClose}>Scan again</Btn>
          </div>
        </>
      )}

      {adding && party && <AddToPartySheet party={party} onClose={() => setAdding(false)} onDone={() => { setAdding(false); setPicked(null) }} />}
    </Sheet>
  )
}
