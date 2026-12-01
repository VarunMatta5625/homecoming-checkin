import { useMemo, useState } from 'react'
import { Icon } from '../components/ui.tsx'
import { GOAL, lanes, meals, plates, waterfall } from '../lib/story.ts'
import type { Row } from '../lib/stats.ts'
import { Card, ProgressRow, StackBar, type Seg as SegData } from './StatsCharts.tsx'

/** The cards of the Overview and Dinner tabs that tell the night in plain pictures. All worked out from the roster on this phone. */

const LANE_CLS = { notYet: 'seg-exp', atDoor: 'q1', inEvent: 'q3', atDinner: 'q5' } as const

export function GoalBar({ arrived, expected }: { arrived: number; expected: number }) {
  const goal = Math.ceil(GOAL * expected)
  const need = Math.max(0, goal - arrived)
  const w = expected ? Math.min(100, (arrived / expected) * 100) : 0
  return (
    <div className="sty-goal">
      <span className="bar" role="img" aria-label={arrived + ' of ' + expected + ' in, goal ' + goal}>
        <i style={{ width: w + '%' }} />
        <u style={{ left: GOAL * 100 + '%' }} />
      </span>
      <span className="t-sub">{need > 0 ? <><b>{need}</b> more to reach {Math.round(GOAL * 100)}% ({goal} people).</> : <>The {Math.round(GOAL * 100)}% goal ({goal} people) is reached.</>}</span>
    </div>
  )
}

type LaneKey = 'notYet' | 'atDoor' | 'inEvent' | 'atDinner'
const BAR_LABEL: Record<LaneKey, string> = { notYet: 'Not here', atDoor: 'At door', inEvent: 'In event', atDinner: 'Dinner' }

export function Lanes({ rows, security, show, title = 'Where is everyone', labels = {}, note }: { rows: Row[]; security: boolean; show?: LaneKey[]; title?: string; labels?: Partial<Record<LaneKey, string>>; note?: string }) {
  const ls = useMemo(() => lanes(rows, security), [rows, security])
  const [open, setOpen] = useState<string | null>(null)
  const list = ls.filter((l) => !show || show.includes(l.key))
  const name = (l: { key: LaneKey; label: string }) => labels[l.key] ?? l.label
  const segs: SegData[] = list.map((l) => ({ n: l.n, cls: LANE_CLS[l.key], label: BAR_LABEL[l.key] }))
  const shown = list.find((l) => l.key === open)
  return (
    <Card title={title} sub="people">
      <StackBar tall aria={title + ': ' + list.map((l) => name(l) + ' ' + l.n).join(', ')} segs={segs} />
      <div className="sty-lanes" role="list">
        {list.map((l) => (
          <button key={l.key} type="button" role="listitem" className={'sty-lane' + (open === l.key ? ' on' : '')} aria-expanded={open === l.key} onClick={() => setOpen(open === l.key ? null : l.key)}>
            <i className={LANE_CLS[l.key]} />
            <span className="grow">{name(l)}</span>
            <b>{l.n}</b>
            <Icon name={open === l.key ? 'chev-d' : 'chev-r'} size="s" />
          </button>
        ))}
      </div>
      {shown && (
        <ul className="sty-names" aria-label={name(shown)}>
          {shown.who.slice(0, 8).map((p) => <li key={p.id}><span>{p.name}</span><b>{p.n}</b></li>)}
          {shown.who.length > 8 && <li className="muted">and {shown.who.length - 8} more parties</li>}
          {shown.who.length === 0 && <li className="muted">Nobody here.</li>}
        </ul>
      )}
      <span className="t-cap muted">{note ?? (security ? 'A pile-up in “Cleared Security, not in” means Event check-in is slow. ' : '') + 'Tap a row for the biggest parties.'}</span>
    </Card>
  )
}

export function Plan({ rows }: { rows: Row[] }) {
  const w = useMemo(() => waterfall(rows), [rows])
  const top = Math.max(w.registered, w.registered - w.notYet + w.addedAtDoor + w.walkIns, 1)
  const steps: { label: string; from: number; to: number; cls: string; text: string }[] = []
  let level = w.registered
  steps.push({ label: 'Registered ahead', from: 0, to: level, cls: 'q3', text: String(level) })
  steps.push({ label: 'Not here yet', from: level - w.notYet, to: level, cls: 'neg', text: '−' + w.notYet })
  level -= w.notYet
  steps.push({ label: 'Added at the door', from: level, to: level + w.addedAtDoor, cls: 'pos', text: '+' + w.addedAtDoor })
  level += w.addedAtDoor
  steps.push({ label: 'Walk-ins', from: level, to: level + w.walkIns, cls: 'pos', text: '+' + w.walkIns })
  level += w.walkIns
  steps.push({ label: 'In now', from: 0, to: level, cls: 'q5', text: String(level) })
  return (
    <Card title="Plan against reality" sub="people">
      <div className="sty-wf">
        {steps.map((s) => (
          <div key={s.label} className="row">
            <span className="lab">{s.label}</span>
            <span className="track">
              <i className={s.cls} style={{ left: (s.from / top) * 100 + '%', width: Math.max(((s.to - s.from) / top) * 100, s.to > s.from ? 0.8 : 0) + '%' }} />
            </span>
            <b>{s.text}</b>
          </div>
        ))}
      </div>
      <span className="t-cap muted">Guest-list parties only. “Not here yet” and “Added at the door” are counted for each of alumni, spouses, kids and parents, so a missing spouse is not hidden by an extra kid. Walk-ins registered on the spot are counted apart, so this starts lower than the registered total elsewhere.</span>
    </Card>
  )
}

export function Plates({ rows }: { rows: Row[] }) {
  const p = useMemo(() => plates(rows), [rows])
  return (
    <Card title="Plates for dinner" sub="people">
      <ProgressRow wide label="Eating now" name="Eating now" t={{ exp: p.worst, arr: p.atDinner }} />
      <ProgressRow wide label="In the event" name="In the event" t={{ exp: p.worst, arr: p.inEvent }} />
      <span className="t-sub">
        Plan for between <b>{p.atDinner}</b> and <b>{p.worst}</b>. <b>{p.inEvent}</b> are in the event and could still sit down.
      </span>
    </Card>
  )
}

export function Meals({ rows }: { rows: Row[] }) {
  const m = useMemo(() => meals(rows), [rows])
  return (
    <Card title="Adult and kids' meals" sub="people">
      <ProgressRow wide label="Adults eating" name="Adults eating" t={{ exp: m.adults.worst, arr: m.adults.now }} />
      <ProgressRow wide label="Kids eating" name="Kids eating" t={{ exp: m.kids.worst, arr: m.kids.now }} />
      <span className="t-cap muted">Adults are alumni, spouses and parents. Out of the most there could be: {m.adults.worst} adults and {m.kids.worst} kids.</span>
    </Card>
  )
}
