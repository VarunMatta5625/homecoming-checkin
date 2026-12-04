import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { backend } from '../backend/index.ts'
import { Banner, Btn, Group, Icon, Kv, RadioList, Sheet } from '../components/ui.tsx'
import { alumniStore, CAMPUS_NAME, enoughToSearch, NO_FILTER, openAlumni, prefillFrom, prepare, searchAlumni, wholeContact, type AlumniFilter, type Alumnus } from '../lib/alumni.ts'
import { useCampus } from '../lib/campus.ts'
import { schoolShort } from '../lib/config.ts'
import { useRegistration } from '../lib/counters.ts'
import { useSyncStatus } from '../lib/hooks.ts'
import { leaveLayers } from '../lib/layers.ts'
import { prefs } from '../lib/prefs.ts'
import { STAGE_LABEL } from '../lib/stage.ts'
import { hasRole, isViewer } from '../lib/types.ts'

const LIMIT = 60
type Remote = { key: string } & ({ state: 'loading' } | { state: 'done'; rows: Alumnus[]; more: boolean } | { state: 'error'; error: string })
const FILTERS: { key: keyof AlumniFilter; label: string }[] = [
  { key: 'year', label: 'Batch year' },
  { key: 'school', label: 'School' },
  { key: 'degree', label: 'Degree' },
  { key: 'department', label: 'Department' },
]

/** The values a filter can take: years newest first, everything else most common first. */
function optionsOf(list: Alumnus[], key: keyof AlumniFilter) {
  const count = new Map<string, number>()
  for (const a of list) {
    const v = key === 'year' ? a.batchYear : a[key]
    if (v !== null && v !== '') count.set(String(v), (count.get(String(v)) ?? 0) + 1)
  }
  return [...count].sort((a, b) => (key === 'year' ? Number(b[0]) - Number(a[0]) : b[1] - a[1] || a[0].localeCompare(b[0])))
}

/** The campus alumni directory: search it, filter it, and start an on-spot registration from it. */
export function AlumniList() {
  const { status, list, fetched, error } = alumniStore.use()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<AlumniFilter>(NO_FILTER)
  const [picking, setPicking] = useState<keyof AlumniFilter | null>(null)
  const [open, setOpen] = useState<Alumnus | null>(null)
  const [remote, setRemote] = useState<Remote | null>(null)
  const query = useDeferredValue(q)
  const { online } = useSyncStatus()
  // What a search of every campus was asked: an answer to something else is not shown.
  const asked = JSON.stringify([query.trim(), filter.year, filter.school])

  // Load what is saved (or download it). Runs again if the copy is deleted or finishes downloading while this is open.
  useEffect(() => {
    if (!list && status !== 'loading' && status !== 'error') void openAlumni()
  }, [list, status])

  const searchEverywhere = useCallback((key: string) => {
    const [text, year, school] = JSON.parse(key) as [string, number | null, string | null]
    setRemote({ key, state: 'loading' })
    // A late answer to an earlier question must not replace the one now showing.
    const answer = (next: Remote) => setRemote((now) => (now?.key === key ? next : now))
    backend.searchAlumni!(text, year, school).then(
      (r) => answer({ key, state: 'done', rows: prepare(r.rows), more: r.more }),
      (e) => answer({ key, state: 'error', error: e instanceof Error ? e.message : 'The search failed' }),
    )
  }, [])

  // A whole mobile number or email is looked up on the server without being asked: it holds them; this phone does not.
  useEffect(() => {
    if (!wholeContact(query) || !online) return
    const t = setTimeout(() => searchEverywhere(asked), 400)
    return () => clearTimeout(t)
  }, [query, asked, online, searchEverywhere])

  const local = useMemo(() => (list ? searchAlumni(list, query, filter, LIMIT) : null), [list, query, filter])
  const options = useMemo(() => (list && picking ? optionsOf(list, picking) : []), [list, picking])
  const answer = remote?.key === asked ? remote : null
  const contact = wholeContact(query)
  const mobile = contact && !query.includes('@')
  // The server's answer to a whole mobile or email is the answer: those people are shown instead of this phone's matches.
  const exact = contact && answer?.state === 'done' && answer.rows.length ? answer : null
  const known = contact && answer?.state === 'done' ? answer.rows.length > 0 : null
  const found = exact ? { total: exact.rows.length, shown: exact.rows } : local
  // A whole number nobody has (or that could not be asked about) must not read as a match: only the last 4 digits agree.
  const contactNote = !mobile || known ? null : known === false ? 'No alumnus on any campus has this mobile number' : 'The whole number is not checked yet (it needs signal)'
  // From a search of every campus, whoever is not already listed above.
  const listed = new Set(found?.shown.map((a) => a.id))
  const elsewhere = !contact && answer?.state === 'done' ? answer.rows.filter((a) => !listed.has(a.id)) : null
  const filtered = q.trim() !== '' || FILTERS.some((f) => filter[f.key] !== null)

  return (
    <>
      <div className="px" style={{ paddingBottom: 12 }}>
        <label className="search">
          <Icon name="search" size="m" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, reg no, mobile or email" aria-label="Search alumni by name, registration number, mobile or email" autoCorrect="off" autoCapitalize="none" enterKeyHint="search" />
        </label>
      </div>
      <div className="fchips scroll-x" style={{ paddingBottom: 14 }}>
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className={'fchip' + (filter[f.key] !== null ? ' on' : '')} aria-haspopup="dialog" disabled={!list} onClick={() => setPicking(f.key)}>
            {filter[f.key] === null ? f.label : f.key === 'school' ? schoolShort(filter.school) : f.key === 'year' ? 'Batch ' + filter.year : filter[f.key]}
            <Icon name="chev-d" size="s" />
          </button>
        ))}
      </div>

      {!list && (
        <div className="empty" style={{ paddingTop: 48 }}>
          {status === 'error' ? (
            <>
              <h2 style={{ fontSize: 22, lineHeight: '28px' }}>Couldn’t get the alumni list</h2>
              <p className="t-body muted">{error}</p>
              <Btn onClick={() => void openAlumni(true)}>Try again</Btn>
            </>
          ) : (
            <p className="t-body muted" role="status">Getting the alumni list{fetched ? ' · ' + fetched.toLocaleString('en-IN') + ' so far' : ''}…</p>
          )}
        </div>
      )}

      {found && found.total > 0 && (
        <>
          {contactNote && (
            <Banner kind="warn" icon="alert" title={contactNote}>
              Anyone below only shares the last 4 digits, or has these digits in their registration number. Check the name with the guest.
            </Banner>
          )}
          <div className="gh-h">{found.total.toLocaleString('en-IN')} alumni · tap to open</div>
          <Rows rows={found.shown} onOpen={setOpen} />
          {found.total > LIMIT && <div className="gh-f">Showing the first {LIMIT}. Type more, or use a filter.</div>}
        </>
      )}

      {found && found.total === 0 && !elsewhere?.length && (
        <div className="empty" style={{ paddingTop: 48 }}>
          <h2 style={{ fontSize: 22, lineHeight: '28px' }}>{known === false ? 'No alumnus on any campus has this ' + (mobile ? 'mobile number' : 'email') : 'No one on this phone’s list matches'}</h2>
          <p className="t-body muted">Check the spelling, or try their registration number or the last 4 digits of their mobile.{q.includes('@') && known === null ? ' Looking up an email needs signal.' : ''}</p>
          {filtered && <Btn kind="secondary" onClick={() => { setQ(''); setFilter(NO_FILTER) }}>Clear filters</Btn>}
        </div>
      )}

      {found && enoughToSearch(query) && !exact && known !== false && (
        <>
          {elsewhere && elsewhere.length > 0 && (
            <>
              <div className="gh-h">From all campuses · {elsewhere.length}{answer?.state === 'done' && answer.more ? '+' : ''}</div>
              <Rows rows={elsewhere} onOpen={setOpen} />
            </>
          )}
          <div className="px stack g2" style={{ paddingTop: 12 }}>
            {elsewhere ? (
              <span className="t-sub muted" role="status">
                {answer?.state === 'done' && answer.more ? 'Too many to show. Add the batch year or more of the name.' : elsewhere.length ? '' : 'No one else on any campus matches.'}
              </span>
            ) : (
              !contact && (
                <Btn kind="secondary" icon="search" disabled={!online || answer?.state === 'loading'} onClick={() => searchEverywhere(asked)}>
                  {answer?.state === 'loading' ? 'Searching…' : 'Search all campuses'}
                </Btn>
              )
            )}
            {!online && <span className="t-sub muted">Searching all campuses needs signal.</span>}
            {answer?.state === 'error' && <span className="t-sub muted" role="alert">{answer.error}</span>}
            {(filter.degree !== null || filter.department !== null) && <span className="t-sub muted">A search of all campuses uses the batch year and school, not degree or department.</span>}
          </div>
        </>
      )}

      {picking && (
        <Sheet title={FILTERS.find((f) => f.key === picking)!.label} onClose={() => setPicking(null)}>
          <div className="group">
            <RadioList
              label={FILTERS.find((f) => f.key === picking)!.label}
              value={filter[picking] === null ? '' : String(filter[picking])}
              options={[{ value: '', label: 'Any' }, ...options.map(([v, n]) => ({ value: v, label: (picking === 'school' ? schoolShort(v) : v) + ' · ' + n.toLocaleString('en-IN') }))]}
              onChange={(v) => {
                setFilter({ ...filter, [picking]: v === '' ? null : picking === 'year' ? Number(v) : v })
                setPicking(null)
              }}
            />
          </div>
        </Sheet>
      )}
      {open && <AlumnusSheet key={open.id} a={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function Rows({ rows, onOpen }: { rows: Alumnus[]; onOpen: (a: Alumnus) => void }) {
  return (
    <div className="group">
      {rows.map((a) => (
        <button key={a.id} type="button" className="rrow" onClick={() => onOpen(a)}>
          <div className="grow stack" style={{ gap: 2 }}>
            <span className="nm">{a.name}</span>
            <span className="meta ellipsis">
              {a.mobileLast4 && <><span className="mono">••••{a.mobileLast4}</span> · </>}
              {[a.batchYear, schoolShort(a.school), a.course].filter(Boolean).join(' · ')}
            </span>
            {a.campus !== undefined && <span className="meta">{CAMPUS_NAME[a.campus] ?? a.campus}</span>}
          </div>
          <Icon name="chev-r" size="s" className="chev" style={{ color: 'var(--text2)', opacity: 0.7 }} />
        </button>
      ))}
    </div>
  )
}

function AlumnusSheet({ a, onClose }: { a: Alumnus; onClose: () => void }) {
  const session = prefs.use().session
  const campus = useCampus()
  const { allowed, at } = useRegistration()
  const navigate = useNavigate()
  const [contact, setContact] = useState<'idle' | 'loading' | { mobile: string | null; email: string | null }>('idle')
  const [error, setError] = useState<string | null>(null)

  const show = async () => {
    setContact('loading')
    setError(null)
    try {
      setContact(await backend.getAlumniContact!(a.id))
    } catch (e) {
      setContact('idle')
      setError(e instanceof Error ? e.message : 'Couldn’t load the contact. Check your signal and try again.')
    }
  }

  return (
    <Sheet title={a.name} onClose={onClose}>
      <div className="group">
        <Kv k="Registration no" v={a.regd} />
        {a.campus !== undefined && <Kv k="Campus" v={CAMPUS_NAME[a.campus] ?? a.campus} />}
        <Kv k="Batch year" v={a.batchYear ?? 'Not listed'} />
        <Kv k="School" v={a.school || 'Not listed'} />
        <Kv k="Course" v={a.course || 'Not listed'} />
        <Kv k="Department" v={a.department || 'Not listed'} />
        <Kv k="Mobile" v={typeof contact === 'object' ? (contact.mobile ?? 'None') : a.mobileLast4 ? '••••' + a.mobileLast4 : 'Not listed'} />
        {typeof contact === 'object' && <Kv k="Email" v={contact.email ?? 'None'} />}
      </div>
      {hasRole(session, 'admin') && typeof contact !== 'object' && (
        <Group footer="Opening it is saved in the audit log. It needs signal and is never kept on this phone." style={{ marginTop: 12 }}>
          <div className="px stack" style={{ padding: 16 }}>
            <Btn kind="secondary" icon="phone" disabled={contact === 'loading'} onClick={() => void show()}>{contact === 'loading' ? 'Loading…' : 'Show mobile and email'}</Btn>
          </div>
        </Group>
      )}
      {error && <div className="err-msg"><Icon name="alert" size="s" />{error}</div>}
      {!isViewer(session) && (
        <div className="btns" style={{ marginTop: 16 }}>
          {allowed ? (
            <Btn icon="user-plus" onClick={() => leaveLayers(() => navigate('/register', { replace: true, state: { prefill: prefillFrom(a, campus) } }))}>Register on the spot</Btn>
          ) : (
            <span className="t-sub muted">New guests register at {STAGE_LABEL[at]}.</span>
          )}
        </div>
      )}
    </Sheet>
  )
}
