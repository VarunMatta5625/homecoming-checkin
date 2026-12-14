// Turns the event-attendees export into the app's guest import file, checked with the app's own rules.
// Run from application/:  node tools/guests/convert.mjs "/path/to/event-attendees.csv"
// Writes next to this script: ready-<name>.csv (import this) and needs-fixing-<name>.csv (edit and run again).
// Both hold real contact details. tools/ is gitignored; delete them when done.
// The pass sender (tools/mailer/app.mjs) uses convert() too.
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const app = join(here, '../..')

// Load the app's own checker (it expects a browser and Vite's build constants).
globalThis.addEventListener = () => {}
const mem = new Map()
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }
const { createServer } = await import(join(app, 'node_modules/vite/dist/node/index.js'))
const vite = await createServer({ root: app, configFile: false, logLevel: 'silent', define: { __APP_VERSION__: '"x"', __BUILD_DATE__: '"x"' }, server: { middlewareMode: true, hmr: false, ws: false } })
const { parseCsv, toCsv, checkGuestFile } = await vite.ssrLoadModule('/src/lib/guestImport.ts')
const { SCHOOLS, schoolShort } = await vite.ssrLoadModule('/src/lib/config.ts')

const COL = {
  name: 'Name', year: 'Year', mobile: 'Mobile', institute: 'institute_name', stream: 'Stream', course: 'Course', email: 'Email',
  spouse: 'Is your spouse accompanying you to the event?', children: 'How many children will be accompanying you?',
  parking: 'Do you need a parking space on the campus?', stay: 'Do you need assistance with Oncampus accommodation (paid)?',
}
const RENAMED = {
  'Will your spouse be accompanying you to the event?': COL.spouse,
  'How many children will accompany you to the event?': COL.children,
  'Do you need assistance with accommodation?': COL.stay,
  'Do you need a parking space on the campus during the event?': COL.parking,
}
const norm = (s) => s.toLowerCase().replace(/[^a-z]/g, '')
function school(institute) {
  const short = institute.replace(/\s*\(Previously[^)]*\)/, '').replace(/,\s*[A-Za-z]+\s*$/, '').trim()
  if (/dental/i.test(short)) return 'GITAM Dental College'
  return SCHOOLS.find((s) => norm(s) === norm(short.replace(/^GITAM\s+/, '')) || norm(schoolShort(s)) === norm(short)) ?? ''
}

export const HEADERS = ['Name', 'Batch year', 'Mobile', 'School', 'Department', 'Course', 'Email', 'Spouse', 'Children', 'Parking', 'Accommodation']
export { parseCsv, toCsv }
export const close = () => vite.close()

/** Every person in the export: `row` is their line for the app's import file, `reasons` is empty when it can be imported. */
export function convert(text) {
  const table = parseCsv(text)
  const top = table.findIndex((r) => r.includes(COL.institute))
  if (top < 0) throw new Error('This does not look like the attendee export: no "institute_name" heading')
  // The form has been reworded once. Newer headings are read as the older ones.
  const head = table[top].map((h) => RENAMED[h] ?? h)
  const missing = Object.values(COL).filter((c) => !head.includes(c))
  if (missing.length) throw new Error('Missing columns: ' + missing.join(', '))
  const people = table.slice(top + 1).filter((r) => r.some((c) => c.trim())).map((cells) => Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').replace(/^'/, '').trim()])))
  const candidates = people.map((p) => {
    const phone = p[COL.mobile].replace(/[\s-]/g, '')
    const reasons = []
    // A foreign number can be 10 digits long in all, so the country code is checked here: the app stores +91 numbers only.
    if (phone.startsWith('+') && !phone.startsWith('+91')) reasons.push('Foreign mobile number: the app stores Indian (+91) numbers only.')
    const s = school(p[COL.institute])
    const row = [p[COL.name], p[COL.year], phone.replace(/^\+91/, ''), s, p[COL.stream], p[COL.course], p[COL.email], p[COL.spouse], p[COL.children], p[COL.parking], p[COL.stay]]
    return { p, row, reasons, school: s }
  })
  const report = checkGuestFile(toCsv(HEADERS, candidates.map((c) => c.row)))
  if (report.fileErrors.length) throw new Error(report.fileErrors.join(' '))
  candidates.forEach((c, i) => {
    c.reasons = [...c.reasons, ...(c.reasons.some((r) => r.startsWith('Foreign')) ? report.rows[i].errors.filter((e) => !e.startsWith('The mobile')) : report.rows[i].errors)]
    if (c.reasons.length) return
    const mobile = report.rows[i].guest.mobile
    if (!/^[6-9]/.test(mobile)) c.reasons = ['Not an Indian mobile number: it should start with 6, 7, 8 or 9.']
    else c.row = c.row.with(2, mobile)
  })
  return { head, candidates }
}

async function main() {
  const input = process.argv[2]
  if (!input) throw new Error('Give the export file: node tools/guests/convert.mjs <file.csv>')
  const { head, candidates } = convert(readFileSync(input, 'utf8'))
  const people = candidates.map((c) => c.p)
  const blanked = new Map()
  const elsewhere = new Map()
  const setAside = []
  const ready = []
  for (const c of candidates) {
    if (c.reasons.length) { setAside.push([...head.map((h) => c.p[h]), c.reasons.join(' ')]); continue }
    ready.push(c.row)
    const city = c.p[COL.institute].match(/,\s*(Bengaluru|Hyderabad)\s*$/)
    if (city) elsewhere.set(city[1], (elsewhere.get(city[1]) ?? 0) + 1)
    if (!c.school) blanked.set(c.p[COL.institute] || '(none given)', (blanked.get(c.p[COL.institute] || '(none given)') ?? 0) + 1)
  }
  const final = checkGuestFile(toCsv(HEADERS, ready))
  const name = basename(input).replace(/\.csv$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+$/, '')
  writeFileSync(join(here, 'ready-' + name + '.csv'), toCsv(HEADERS, ready))
  writeFileSync(join(here, 'needs-fixing-' + name + '.csv'), toCsv([...head, 'Reason'], setAside))
  await vite.close()

  console.log(people.length + ' in the export: ' + ready.length + ' ready, ' + setAside.length + ' need fixing')
  console.log('Ready file re-checked: ' + final.rows.filter((r) => r.errors.length).length + ' errors, ' + final.rows.filter((r) => r.warnings.length).length + ' share a mobile with an earlier row (kept, flagged for review)')
  const why = new Map()
  for (const r of setAside) {
    const k = r.at(-1).replace(/“[^”]*”/g, '…')
    why.set(k, (why.get(k) ?? 0) + 1)
  }
  console.log('\nNeed fixing:')
  for (const [k, n] of why) console.log('  ' + n + '  ' + k)
  if (blanked.size) console.log('\nSchool left blank (not in the app\'s list):')
  for (const [k, n] of blanked) console.log('  ' + n + '  ' + k)
  for (const [city, n] of elsewhere) console.log('\nIncluded in ready: ' + n + ' who studied in ' + city + '. Delete them from the ready file if they attend elsewhere.')
  console.log('\nFiles are in ' + here)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
