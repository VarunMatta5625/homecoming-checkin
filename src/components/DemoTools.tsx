import { getCampus, setCampus, useCampus } from '../lib/campus.ts'
import { resetDemoData } from '../lib/actions.ts'
import { prefs } from '../lib/prefs.ts'
import { checkOnline } from '../lib/sync.ts'
import { Group, Switch } from './ui.tsx'

/** Account sheet tools that only make sense on the built-in fake data. Never rendered against real projects. */
export function DemoTools({ onDone }: { onDone: () => void }) {
  const p = prefs.use()
  const campus = useCampus()
  return (
    <Group header="Demo tools" footer="Only shown while the app runs on demo data.">
      <div className="cell"><span className="grow">Pretend there’s no signal</span><Switch on={p.demoOffline} onChange={(demoOffline) => { prefs.set({ demoOffline }); void checkOnline() }} label="Pretend offline" /></div>
      <div className="cell">
        <span className="grow">Verification and Security (Bengaluru)</span>
        <Switch on={campus.securityStep} onChange={(securityStep) => { setCampus({ ...getCampus(), code: securityStep ? 'BLR' : 'VSKP', name: securityStep ? 'Bengaluru' : 'Visakhapatnam', securityStep, verificationStep: securityStep }); prefs.set({ counter: null }); onDone() }} label="Verification and Security stages" />
      </div>
      <button type="button" className="cell" onClick={() => { prefs.set({ sessionExpired: true }); onDone() }}><span className="grow">Expire my session</span></button>
      <button type="button" className="cell" onClick={() => void resetDemoData().then(onDone)}><span className="grow">Reset demo data</span></button>
    </Group>
  )
}
