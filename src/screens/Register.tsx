import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { DetailsStep } from '../components/DetailsStep.tsx'
import { Qr } from '../components/Qr.tsx'
import { Screen } from '../components/layout.tsx'
import { ActionSheet, Btn, Chip, Group, Icon, ParkingChip, RadioList, Seg, Sheet, Stepper, Banner } from '../components/ui.tsx'
import { Wheel } from '../components/Wheel.tsx'
import { WhatsAppPass } from '../components/WhatsAppPass.tsx'
import { getCampus, useCampus } from '../lib/campus.ts'
import { useRegistration } from '../lib/counters.ts'
import { MAX_PARENTS, REASONS_RAISE, REGISTER_MAX_KIDS } from '../lib/config.ts'
import { doorLimitOf, STAGE_LABEL, stagesOf } from '../lib/stage.ts'
import { findPossibleDuplicate, registerOnSpot } from '../lib/actions.ts'
import { firstName, fmtTime, mobileDigits, partyDesc } from '../lib/format.ts'
import { useSyncStatus } from '../lib/hooks.ts'
import { qrPayload } from '../lib/ids.ts'
import { leaveLayers } from '../lib/layers.ts'
import { prefs } from '../lib/prefs.ts'
import { hasRole } from '../lib/types.ts'
import type { Parking, Party, Ynm } from '../lib/types.ts'

export interface Form {
  name: string
  mobile: string
  email: string
  batchYear: number | null
  school: string | null
  course: string
  spouse: Ynm
  children: number
  parents: number
  /** Counted with the check-in this registration records (not on the guest list). */
  siblings: number
  parking: Parking
}
const EMPTY: Form = { name: '', mobile: '', email: '', batchYear: null, school: null, course: '', spouse: 'no', children: 0, parents: 0, siblings: 0, parking: 'none' }
const yearsOf = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i)

type Errors = Partial<Record<'name' | 'mobile' | 'email' | 'batchYear' | 'school' | 'course', string>>

export function validate(f: Form, min: number, max: number): Errors {
  const e: Errors = {}
  if (f.name.trim().length < 2) e.name = 'Enter the alumnus’s full name'
  else if (f.name.trim().length > 200) e.name = 'The name is too long (200 letters at most)'
  if (mobileDigits(f.mobile).length !== 10) e.mobile = 'Mobile needs 10 digits'
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = 'The email does not look right'
  if (f.batchYear === null) e.batchYear = 'Choose a batch year (' + min + '–' + max + ')'
  if (!f.school) e.school = 'Choose a school'
  if (!f.course.trim()) e.course = 'Enter the course'
  else if (f.course.trim().length > 200) e.course = 'The course is too long (200 letters at most)'
  return e
}

export function RegisterScreen() {
  const campus = useCampus()
  const years = yearsOf(campus.minBatchYear, campus.maxBatchYear)
  // Opened from the alumni list: start with what it knows. Every field stays editable.
  const prefill = (useLocation().state as { prefill?: Partial<Form> } | null)?.prefill
  const [form, setForm] = useState<Form>(() => ({ ...EMPTY, ...prefill }))
  const [errors, setErrors] = useState<Errors>({})
  const [tried, setTried] = useState(false)
  const [picker, setPicker] = useState<'batch' | 'school' | null>(null)
  const [dup, setDup] = useState<Party | null>(null)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  /** The full mobile stays in memory only, for the WhatsApp button on this one screen. */
  const [pass, setPass] = useState<{ party: Party; mobile: string; at: number | null; offline: boolean; siblings: number } | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  /** The optional notes step, shown once between registering and the pass. Only where registering also checked the guest in. */
  const [noting, setNoting] = useState(false)
  const { session } = prefs.use()
  const status = useSyncStatus()
  const navigate = useNavigate()
  const { allowed } = useRegistration()

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    const next = { ...form, [k]: v }
    setForm(next)
    if (tried) setErrors(validate(next, campus.minBatchYear, campus.maxBatchYear))
  }
  const dirty = JSON.stringify(form) !== JSON.stringify(EMPTY)
  const size = 1 + (form.spouse === 'no' ? 0 : 1) + form.children + form.parents + form.siblings
  // Registering records a check-in only where Event check-in is the first stage; siblings are counted with it.
  const siblingsOk = !campus.securityStep
  const needReason = siblingsOk && form.siblings > 0 && !hasRole(session, 'admin')

  const create = async (duplicateOf: string | null) => {
    if (busy) return
    setBusy(true)
    try {
      const offline = !status.online
      const { party, entry } = await registerOnSpot({
        name: form.name,
        mobile: form.mobile,
        email: form.email,
        batchYear: form.batchYear!,
        school: form.school!,
        course: form.course,
        spouse: form.spouse,
        children: form.children,
        parents: form.parents,
        siblings: siblingsOk ? form.siblings : 0,
        reason: needReason ? reason ?? undefined : undefined,
        parking: form.parking,
        duplicateOf,
      })
      setDup(null)
      setPass({ party, mobile: mobileDigits(form.mobile), at: entry?.clientAt ?? null, offline, siblings: siblingsOk ? form.siblings : 0 })
      setNoting(entry !== null)
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    const e = validate(form, campus.minBatchYear, campus.maxBatchYear)
    setTried(true)
    setErrors(e)
    if (Object.keys(e).length || (needReason && !reason)) return
    const hit = await findPossibleDuplicate(form.mobile, form.name, form.batchYear!)
    if (hit) setDup(hit)
    else await create(null)
  }

  // New guests are registered where guests first come in. A phone at another counter goes back to scanning.
  if (!allowed && !pass) return <Navigate to="/scan" replace />
  if (pass && noting) {
    return (
      <Screen topRow={false}>
        <DetailsStep partyId={pass.party.id} name={pass.party.leadName} heads={pass.party.partySize + pass.siblings} onFinish={() => setNoting(false)} />
      </Screen>
    )
  }
  if (pass) return <PassView party={pass.party} mobile={pass.mobile} at={pass.at} offline={pass.offline} siblings={pass.siblings} onAgain={() => { setPass(null); setForm(EMPTY); setReason(null); setErrors({}); setTried(false) }} />

  const errCount = Object.keys(errors).length
  const err = (k: keyof Errors) => errors[k] && <div className="err-msg"><Icon name="alert" size="s" />{errors[k]}</div>

  return (
    <Screen topRow={false}>
      <div className="navrow">
        <button type="button" className="navbtn" style={{ paddingLeft: 0 }} onClick={() => (dirty ? setDiscard(true) : navigate('/scan', { replace: true }))}>
          Cancel
        </button>
      </div>
      <h1 className="lt">Register</h1>
      <p className="t-sub muted px5" style={{ margin: '0 0 12px' }}>
        {tried && errCount ? 'Fix ' + errCount + (errCount === 1 ? ' thing' : ' things') + ' to create the pass.' : 'For alumni who arrive without a pass.'}
      </p>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }} noValidate>
        <Group header="Alumnus">
          <label className={'cell' + (errors.name ? ' err' : '')}>
            <span style={{ width: 96, flex: 'none' }}>Name</span>
            <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Full name" autoComplete="off" autoCapitalize="words" aria-invalid={!!errors.name} />
          </label>
          <label className={'cell' + (errors.mobile ? ' err' : '')}>
            <span style={{ width: 96, flex: 'none' }}>Mobile</span>
            <input className="num" value={form.mobile} onChange={(e) => set('mobile', e.target.value.replace(/[^\d\s+]/g, ''))} placeholder="+91" inputMode="tel" autoComplete="off" aria-invalid={!!errors.mobile} />
          </label>
          <label className={'cell' + (errors.email ? ' err' : '')}>
            <span style={{ width: 96, flex: 'none' }}>Email</span>
            <input value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="Optional" inputMode="email" autoCapitalize="none" autoComplete="off" aria-invalid={!!errors.email} />
          </label>
        </Group>
        {err('name')}
        {err('mobile')}
        {err('email')}

        <Group header="Studies" style={{ marginTop: 20 }}>
          <button type="button" className={'cell' + (errors.batchYear ? ' err' : '')} onClick={() => setPicker('batch')}>
            <span className="grow">Batch year</span>
            <span className="val">{form.batchYear ?? 'Choose'}</span>
            <Icon name="chev-r" size="s" className="chev" />
          </button>
          <button type="button" className={'cell' + (errors.school ? ' err' : '')} onClick={() => setPicker('school')}>
            <span className="grow">School</span>
            <span className="val">{form.school?.replace('School of ', '') ?? 'Choose'}</span>
            <Icon name="chev-r" size="s" className="chev" />
          </button>
          <label className={'cell' + (errors.course ? ' err' : '')}>
            <span style={{ width: 96, flex: 'none' }}>Course</span>
            <input value={form.course} onChange={(e) => set('course', e.target.value)} placeholder="e.g. B.Tech, Mechanical" autoComplete="off" autoCapitalize="words" />
          </label>
        </Group>
        {err('batchYear')}
        {err('school')}
        {err('course')}

        <Group header="Party" style={{ marginTop: 20 }}>
          <div className="cell" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <span>Spouse coming?</span>
            <Seg label="Spouse coming" value={form.spouse} onChange={(v) => set('spouse', v)} options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }, { value: 'maybe', label: 'Maybe' }]} />
          </div>
          <div className="cell">
            <span className="grow">Kids</span>
            <Stepper value={form.children} min={0} max={REGISTER_MAX_KIDS} onChange={(n) => set('children', n)} label="Kids" />
          </div>
          <div className="cell">
            <span className="grow">Parents</span>
            <Stepper value={form.parents} min={0} max={MAX_PARENTS} onChange={(n) => set('parents', n)} label="Parents" />
          </div>
          {siblingsOk && (
            <div className="cell">
              <span className="grow">Siblings</span>
              <Stepper value={form.siblings} min={0} max={doorLimitOf(session).siblings} onChange={(n) => set('siblings', n)} label="Siblings" />
            </div>
          )}
        </Group>
        {needReason && (
          <Group header="Why siblings? · required" style={{ marginTop: 20 }}>
            <RadioList label="Reason" options={REASONS_RAISE} value={reason} onChange={setReason} />
          </Group>
        )}

        <Group header="Parking" style={{ marginTop: 20 }} footer={'Party of ' + size + (form.spouse === 'maybe' ? ' (spouse: Maybe)' : '') + '. One QR for everyone.'}>
          <div className="cell" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <Seg label="Parking" value={form.parking} onChange={(v) => set('parking', v)} options={[{ value: 'none', label: 'None' }, { value: 'two_wheeler', label: '2-wheeler' }, { value: 'four_wheeler', label: '4-wheeler' }]} />
          </div>
        </Group>
        <div className="cta-space" />
        <div className="sticky-cta">
          <Btn type="submit" icon="qr" disabled={busy || (needReason && !reason)}>Create pass</Btn>
        </div>
      </form>

      {picker === 'batch' && <YearSheet years={years} current={form.batchYear} onClose={() => setPicker(null)} onPick={(y) => { set('batchYear', y); setPicker(null) }} />}
      {picker === 'school' && (
        <Sheet title="School" onClose={() => setPicker(null)}>
          <div className="group" role="radiogroup" aria-label="School">
            {campus.schools.map((s) => (
              <button key={s} type="button" className="cell" role="radio" aria-checked={form.school === s} onClick={() => { set('school', s); setPicker(null) }}>
                <span className="grow">{s}</span>
                <span className={'radio' + (form.school === s ? ' on' : '')}>{form.school === s && <Icon name="check" size="s" />}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {dup && (
        <Sheet title="Check before you continue" onClose={() => setDup(null)}>
          <div className="rhead warn">
            <div className="ricon"><Icon name="users" size="l" /></div>
            <div className="stack"><span className="rlabel">Possible duplicate</span><span className="rsub">Same mobile ••••{dup.mobileLast4}</span></div>
          </div>
          <p className="t-body px5" style={{ margin: 0 }}>Someone with this mobile is already registered:</p>
          <div className="card" style={{ margin: '0 16px', padding: '14px 16px', background: 'var(--fill2)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="t-head">{dup.leadName}</span>
            <span className="t-sub muted">Batch {dup.batchYear} · {dup.course} · Party of {dup.partySize}</span>
          </div>
          <div className="btns">
            <Btn onClick={() => leaveLayers(() => navigate('/guest/' + dup.id))}>Open that guest</Btn>
            <Btn kind="secondary" disabled={busy} onClick={() => void create(dup.id)}>Register anyway</Btn>
          </div>
        </Sheet>
      )}
      {discard && (
        <ActionSheet
          title="Discard this registration?"
          body={(form.name.trim() ? firstName(form.name) + '’s' : 'These') + ' details will be lost.'}
          onClose={() => setDiscard(false)}
          actions={[{ label: 'Discard', kind: 'danger', onClick: () => { setDiscard(false); setForm(EMPTY); setErrors({}); setTried(false) } }]}
        />
      )}
    </Screen>
  )
}

function YearSheet({ years, current, onPick, onClose }: { years: number[]; current: number | null; onPick: (y: number) => void; onClose: () => void }) {
  const [i, setI] = useState(Math.max(0, current ? years.indexOf(current) : years.indexOf(2014)))
  return (
    <Sheet title="Batch year" onClose={onClose}>
      <Wheel items={years.map(String)} index={i} onChange={setI} label="Batch year" />
      <div className="px"><Btn onClick={() => onPick(years[i]!)}>Use {years[i]}</Btn></div>
    </Sheet>
  )
}

function PassView({ party, mobile, at, offline, siblings, onAgain }: { party: Party; mobile: string; at: number | null; offline: boolean; siblings: number; onAgain: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const share = async () => {
    const EVENT_NAME = getCampus().eventName
    const text = EVENT_NAME + ' pass for ' + party.leadName + '. Pass code ' + party.passCode
    try {
      if (navigator.share) await navigator.share({ title: EVENT_NAME + ' pass', text })
      else {
        await navigator.clipboard.writeText(text)
        setCopied(true)
      }
    } catch {
      /* share sheet dismissed */
    }
  }

  return (
    <Screen topRow={false}>
      <div className="navrow" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="navbtn" onClick={onAgain}>Done</button>
      </div>
      <div className="stack center" style={{ alignItems: 'center', padding: '0 24px', gap: 8 }}>
        {at === null ? <Chip kind="warn" icon="alert">Registered · {STAGE_LABEL[stagesOf(getCampus())[0]!]} still to do</Chip> : <Chip kind="ok" icon="check-circle">Checked in · {fmtTime(at)}</Chip>}
        <h1 className="t-title" style={{ margin: '6px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 700 }}>Welcome back to campus, {firstName(party.leadName)}!</h1>
        <p className="t-sub muted" style={{ margin: 0 }}>Batch of {party.batchYear} · {party.course}</p>
      </div>
      <div className="card stack" style={{ margin: '16px 40px 0', padding: 16, alignItems: 'center', gap: 12, boxShadow: 'var(--shadow)' }}>
        <Qr text={qrPayload(party.qrToken, getCampus().passPrefix)} label={'QR pass for ' + party.leadName} />
        <div className="stack" style={{ alignItems: 'center' }}>
          <span className="t-cap muted">PASS CODE</span>
          <span style={{ fontSize: 26, fontWeight: 700, letterSpacing: 3 }}>{party.passCode}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Chip icon="users">Party of {party.partySize + siblings}</Chip>
          <ParkingChip parking={party.parking} />
        </div>
        <span className="t-cap muted center">{partyDesc(party.spouse, party.children, party.parents, siblings)}</span>
      </div>
      {offline && (
        <div style={{ marginTop: 16 }}>
          <Banner kind="warn" icon="wifi-off">Saved on this phone. It will sync when signal is back. Other phones can’t scan this pass until then, but they can find it by name.</Banner>
        </div>
      )}
      <div className="btns" style={{ marginTop: 20 }}>
        <WhatsAppPass party={party} mobile={mobile} />
        <Btn kind="secondary" icon="share" onClick={share}>{copied ? 'Copied to clipboard' : 'Share pass'}</Btn>
        <Btn kind="plain" onClick={onAgain}>Register another</Btn>
      </div>
    </Screen>
  )
}
