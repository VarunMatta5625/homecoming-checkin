// Differential test, step 1: random scan/undo sequences, decided by the phone's own rules (stage.ts + state.ts), written as SQL
// that qa/diff_run.sh replays against the real database functions. Any difference shows up in the _diff table.
// Run: DIFF_OUT=/path/out.sql npx vitest run src/test/diffGen.test.ts
// @vitest-environment jsdom
import { writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import { allowance, undoBlockedBy, whyNot } from '../lib/stage.ts'
import { eventKinds, partyState } from '../lib/state.ts'
import type { Checkpoint, Party, ScanEvent } from '../lib/types.ts'
import { ev, party, resetIds, T0 } from './fixtures.ts'

function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32) }
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')

describe.skipIf(!process.env.DIFF_OUT)('differential generator', () => {
  it('writes the scenarios', () => {
    const out: string[] = []
    const rand = rng(Number(process.env.DIFF_SEED ?? 42))
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]!
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
    let id = 0
    const N = Number(process.env.DIFF_N ?? 400)
    for (let sc = 0; sc < N; sc++) {
      resetIds()
      const sec = rand() < 0.4
      const stages: Checkpoint[] = sec ? ['security', 'entry', 'dinner'] : ['entry', 'dinner']
      const spouse = pick(['no', 'yes', 'maybe'] as const)
      const p: Party = { ...party({ spouse, children: int(0, 3), extraSpouse: rand() < 0.15 ? 1 : 0, extraKids: rand() < 0.15 ? 1 : 0 }), id: uuid(++id) }
      p.partySize = 1 + (spouse === 'no' ? 0 : 1) + p.children + p.extraSpouse + p.extraKids
      out.push(`reset role;`)
      out.push(`update event_settings set security_step = ${sec};`)
      out.push(`insert into parties (id, pass_code, qr_token, lead_name, batch_year, spouse, children, extra_spouse, extra_kids) values ('${p.id}', 'DF${sc}', 'dq${sc}', 'Diff ${sc}', 2000, '${spouse}', ${p.children}, ${p.extraSpouse}, ${p.extraKids});`)
      out.push(`select _as_token((select id from auth.users where email='adm@x.test'),'adm@x.test','https://hub.test/auth/v1',true); select whoami();`)
      const accepted: ScanEvent[] = []
      for (let i = 0; i < 14; i++) {
        const live = accepted.filter((e) => e.action === 'pass' && !accepted.some((v) => v.action === 'void' && v.voidsEventId === e.id))
        const state = () => partyState(p, accepted)
        if (live.length && rand() < 0.3) {
          const target = pick(live)
          const blocked = undoBlockedBy(state(), p, target)
          const e = ev(p.id, target.checkpoint, 0, T0 + i, { id: uuid(++id), action: 'void', voidsEventId: target.id, reason: 'x', alumnus: undefined })
          out.push(`select _dpb(${sc}, ${i}, 'void', jsonb_build_object('type','event','id','${e.id}','payload',jsonb_build_object('id','${e.id}','partyId','${p.id}','checkpoint','${e.checkpoint}','action','void','voidsEventId','${target.id}','reason','x','method','staff','deviceId','${uuid(999999)}','clientAt',${T0 + i})), '${blocked ? 'rejected' : 'accepted'}');`)
          if (!blocked) accepted.push(e)
        } else {
          const cp = pick(stages)
          const kinds = { alumnus: int(0, 1), spouse: int(0, 2), kids: int(0, 3) }
          const problem = kinds.alumnus + kinds.spouse + kinds.kids === 0 ? 'none' : whyNot(allowance(state(), cp, sec), kinds)
          const e = ev(p.id, cp, kinds.alumnus + kinds.spouse + kinds.kids, T0 + i, { id: uuid(++id), ...kinds })
          out.push(`select _dpb(${sc}, ${i}, 'pass ${cp} a${kinds.alumnus} s${kinds.spouse} k${kinds.kids}', jsonb_build_object('type','event','id','${e.id}','payload',jsonb_build_object('id','${e.id}','partyId','${p.id}','checkpoint','${cp}','action','pass','alumnus',${kinds.alumnus},'spouse',${kinds.spouse},'kids',${kinds.kids},'method','qr','deviceId','${uuid(999999)}','clientAt',${T0 + i})), '${problem ? 'rejected' : 'accepted'}');`)
          if (!problem) accepted.push(e)
        }
        void eventKinds
      }
      const st = partyState(p, accepted).stages
      out.push(`insert into _expect values ('${p.id}', ${st.security.alumnus}, ${st.security.spouse}, ${st.security.kids}, ${st.entry.alumnus}, ${st.entry.spouse}, ${st.entry.kids}, ${st.dinner.alumnus}, ${st.dinner.spouse}, ${st.dinner.kids});`)
    }
    writeFileSync(process.env.DIFF_OUT!, out.join('\n') + '\n')
  })
})

// Step 1 for guest import: whatever the phone's checker accepts from random files must be accepted by admin_import_guests.
import { checkGuestFile } from '../lib/guestImport.ts'
describe.skipIf(!process.env.GUESTS_OUT)('guest import generator', () => {
  it('writes accepted rows as SQL', () => {
    const rand = rng(Number(process.env.DIFF_SEED ?? 5))
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]!
    const HEAD = 'Name,Batch year,Mobile,School,Department,Course,Email,Spouse,Children,Parking,Accommodation'
    const names = ['Ravi Kumar', "O'Brien Pat", 'Zoë Müller', '李小龍 Li', 'A B', 'Dr. Ann-Marie "Annie" Lee', 'x'.repeat(150), '=cmd|x', 'Ravi, Kumar', '  Padded   Name  ', 'ĀĒĪ Ōū']
    const mobiles = ['9876543210', '+91 98765 43210', '09876543210', '919876543210', '(98765) 43210', '98765-43210', '9876543210.0', '0091 9876543210']
    const out: string[] = []
    let accepted = 0
    for (let f = 0; f < 60; f++) {
      const rows = [HEAD]
      for (let r = 0; r < 40; r++) rows.push([pick(names), String(1990 + Math.floor(rand() * 30)), pick(mobiles), pick(['', 'School of Technology']), pick(['', 'Mech, Eng', "Q'n"]), pick(['', 'B.Tech']), pick(['', 'a@b.co', 'x@y.in', 'bad']), pick(['', 'Yes', 'no', 'Maybe', 'x']), pick(['', '0', '3', '10', '11']), pick(['', 'none', '2-wheeler', 'car', 'zz']), pick(['', 'yes', 'no', 'q'])].map((c) => '"' + c.replace(/"/g, '""') + '"').join(','))
      const rep = checkGuestFile(rows.join('\r\n'))
      const good = rep.rows.filter((r) => r.guest).map((r) => r.guest!)
      if (!good.length) continue
      accepted += good.length
      const json = JSON.stringify(good).replace(/'/g, "''")
      out.push(`select _dgi(${f}, '${json}'::jsonb);`)
    }
    out.unshift(`-- ${accepted} accepted rows`)
    writeFileSync(process.env.GUESTS_OUT!, out.join('\n') + '\n')
  })
})
