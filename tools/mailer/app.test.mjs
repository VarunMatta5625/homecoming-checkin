// Run from application/:  node --test tools/mailer/app.test.mjs   (made-up people, no network)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { toCsv, close } from '../guests/convert.mjs'
import { createApp, qrText } from './app.mjs'

const HEAD = ['Name', 'Course', 'Stream', 'Year', 'institute_name', 'Email', 'Mobile', 'Status', 'Is your spouse accompanying you to the event?', 'How many children will be accompanying you?', 'Do you need assistance with Oncampus accommodation (paid)?', 'Do you need a parking space on the campus?']
const reg = (name, email, mobile, year = '2010') => [name, 'B.Tech', 'CSE', year, 'GITAM School of Technology, Visakhapatnam', email, mobile, 'Going', 'No', '0', 'No', 'No']
const exportCsv = (...rows) => toCsv(HEAD, rows)
const PASS = ['pass_code', 'qr_token', 'lead_name', 'mobile', 'email']
const guest = (n, name, email, mobile, token = 'tokentokentokentoken0' + n) => ['GH26-AAAA' + n, token, name, '+91' + mobile, email]
const passCsv = (...rows) => toCsv(PASS, rows)

const asha = reg('Asha Rao', 'asha@example.com', '+91-9000000001')
const ravi = reg('Ravi Kumar', 'ravi@example.com', '+91-9000000002')
const raviAgain = reg('Ravi  kumar', 'ravi.k@example.com', '+91-9000000002')
const meena = reg('Meena Das', 'meena@example.com', '+91-9000000002') // shares Ravi's phone: a different person
const bad = reg('Bad Year', 'bad@example.com', '+91-9000000003', '2031')

async function start(dir = mkdtempSync(join(tmpdir(), 'sender-')), behave = () => {}, test = false) {
  const mails = []
  const app = createApp({ dataDir: dir, test, pause: 0, send: async (raw) => { const to = raw.split('\r\n')[0].slice(4); behave(to); mails.push({ to, raw }) } })
  const server = await app.listen(0)
  const base = 'http://localhost:' + server.address().port
  const post = async (action, body = {}) => {
    const r = await fetch(base + '/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ campus: 'VSKP', ...body }) })
    return { ok: r.ok, ...(await r.json()) }
  }
  const state = async () => (await fetch(base + '/state?campus=VSKP')).json()
  const upload = (text) => post('upload', { name: 'x.csv', text })
  const sendNow = async () => { const r = await post('send', { count: (await state()).sendable }); await app.finished(); return r }
  return { dir, mails, post, state, upload, sendNow, base, stop: () => { server.closeAllConnections(); server.close() } }
}
const status = (list, email) => list.find((x) => x.email === email).status
const bodyOfFirstPart = (raw) => Buffer.from(raw.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString()

test('duplicates are held, nobody is imported twice, each pass is mailed once', async () => {
  const a = await start()
  await a.upload(exportCsv(asha, ravi, raviAgain, meena, bad))
  let s = await a.state()
  assert.deepEqual(s.people.map((p) => p.status), ['new', 'new', 'ask', 'new', 'fix'])
  assert.equal((await a.post('importFile')).ok, false, 'needs the pass list first')

  await a.upload(passCsv(guest(9, 'Test Guest', 'fake@example.com', '9111111111')))
  const file = await a.post('importFile')
  assert.equal(file.csv.trim().split('\r\n').length, 4, 'heading and the three new people')
  assert.equal((await a.post('importFile')).ok, false, 'no second file while one waits')
  await a.post('decide', { key: s.people[2].key, choice: 'same' })

  // The app's pass list puts ' before a token that starts with "-".
  await a.upload(passCsv(
    guest(1, 'Asha Rao', 'asha@example.com', '9000000001', "'-ashaTokenAshaToken00"),
    guest(2, 'Ravi Kumar', 'ravi@example.com', '9000000002'),
    guest(3, 'Meena Das', 'meena@example.com', '9000000002'),
    guest(9, 'Test Guest', 'fake@example.com', '9111111111')))
  s = await a.state()
  assert.equal(s.pending, 0)
  assert.deepEqual(s.people.map((p) => p.status), ['pass', 'pass', 'same', 'pass', 'fix'])
  assert.equal(s.sendable, 3, 'the test guest in the database is not a registration: never mailed')

  assert.equal((await a.post('test', { to: 'me@example.com' })).ok, true)
  assert.deepEqual([...new Set(a.mails.splice(0).map((m) => m.to))], ['me@example.com'])
  assert.equal((await a.state()).sendable, 3, 'a test marks nothing as sent')

  assert.equal((await a.post('send', { count: 2 })).ok, false, 'typed number must match')
  await a.sendNow()
  assert.deepEqual(a.mails.map((m) => m.to), ['asha@example.com', 'ravi@example.com', 'meena@example.com'])
  assert.ok(bodyOfFirstPart(a.mails[0].raw).includes('t=-ashaTokenAshaToken00'), 'apostrophe removed from the token')
  assert.equal(qrText({ code: 'GH26-AAAA1', token: '-ashaTokenAshaToken00' }), 'GH26:-ashaTokenAshaToken00')
  a.stop()

  // Restart, upload everything again: nothing to send, nothing to import.
  const b = await start(a.dir)
  await b.upload(exportCsv(asha, ravi, raviAgain, meena, bad))
  s = await b.state()
  assert.equal(s.sendable, 0)
  assert.equal(s.people.filter((p) => p.status === 'new').length, 0)
  assert.equal((await b.post('send', { count: 0 })).ok, false)

  // The list was replaced in the app: new tokens. Held until a person says so.
  await b.upload(passCsv(guest(5, 'Asha Rao', 'asha@example.com', '9000000001')))
  assert.equal(status((await b.state()).passes, 'asha@example.com'), 'oldpass')
  await b.post('resolve', { code: 'GH26-AAAA5', answer: 'newpass' })
  assert.equal((await b.state()).sendable, 1)
  b.stop()
})

const two = () => [exportCsv(asha, ravi), passCsv(guest(1, 'Asha Rao', 'asha@example.com', '9000000001'), guest(2, 'Ravi Kumar', 'ravi@example.com', '9000000002'))]
const mailError = (kind) => Object.assign(new Error(kind), { kind })

test('a failed, unsure or stopped send is never repeated by accident', async () => {
  let mode = 'stop'
  const a = await start(undefined, (to) => { if (mode === 'stop') throw mailError('stop'); if (to.startsWith('asha') && mode) throw mailError(mode) })
  for (const f of two()) await a.upload(f)
  await a.sendNow()
  assert.equal((await a.state()).sendable, 2, 'quota or sign-in trouble: nothing is marked')
  mode = 'unsure'
  await a.sendNow()
  let s = await a.state()
  assert.equal(status(s.passes, 'asha@example.com'), 'check')
  assert.equal(status(s.passes, 'ravi@example.com'), 'sent')
  assert.equal(s.sendable, 0)
  await a.post('resolve', { code: 'GH26-AAAA1', answer: 'resend' })
  mode = 'refused'
  await a.sendNow()
  s = await a.state()
  assert.equal(status(s.passes, 'asha@example.com'), 'failed')
  assert.equal(s.sendable, 1)
  mode = ''
  await a.sendNow()
  assert.deepEqual(a.mails.map((m) => m.to), ['ravi@example.com', 'asha@example.com'])
  a.stop()
})

test('a send cut off by a crash is shown for checking, and the daily limit holds', async () => {
  const a = await start()
  for (const f of two()) await a.upload(f)
  await a.post('settings', { subject: 'Pass', date: '12 December 2026', note: '', cap: 1 })
  await a.sendNow()
  assert.equal(a.mails.length, 1)
  a.stop()
  const file = join(a.dir, 'state.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  saved.campuses.VSKP.sent['GH26-AAAA1'].status = 'sending'
  writeFileSync(file, JSON.stringify(saved))
  const b = await start(a.dir)
  assert.equal(status((await b.state()).passes, 'asha@example.com'), 'check')
  b.stop()
})

test('a second batch is never offered Replace, even before anything is sent', async () => {
  const a = await start()
  await a.upload(exportCsv(asha))
  await a.upload(passCsv(guest(9, 'Test Guest', 'fake@example.com', '9111111111')))
  assert.equal((await a.state()).mayReplace, true)
  await a.post('importFile')
  await a.upload(passCsv(guest(1, 'Asha Rao', 'asha@example.com', '9000000001')))
  await a.upload(exportCsv(asha, ravi))
  assert.equal((await a.state()).mayReplace, false)
  assert.equal((await a.post('importFile')).csv.trim().split('\r\n').length, 2, 'only the second person')
  a.stop()
})

test('a second registration with the name written differently is asked about', async () => {
  const a = await start()
  await a.upload(exportCsv(ravi,
    reg('Mr. Kumar Ravi', 'r2@example.com', '+91-9000000002'), // title and word order
    reg('Ravi Kumar', 'r3@example.com', '+91-9000000007'), // same name and year, another phone
    reg('Sita Devi', 'sita@example.com', '+91-9000000002'), // same phone, another person
    reg('Ravi Kumar', 'r4@example.com', '+91-9000000008', '1999'))) // a common name, another year
  assert.deepEqual((await a.state()).people.map((p) => p.status), ['new', 'ask', 'ask', 'new', 'new'])
  a.stop()
})

test('the email names the campus the codes came from, with that campus date', async () => {
  const a = await start()
  for (const c of ['VSKP', 'BLR']) for (const [i, f] of two().entries()) await a.post('upload', { campus: c, name: i + '.csv', text: f })
  const preview = async (c) => (await fetch(a.base + '/preview?campus=' + c)).text()
  const blr = await preview('BLR')
  assert.ok(blr.includes('Homecoming 2026 Bengaluru') && blr.includes('5th December 2026'))
  assert.ok(!/Visakhapatnam|test invitation|GITAM HOMECOMING/.test(blr))
  assert.ok((await preview('VSKP')).includes('12 December 2026'))
  a.stop()
})

test('an old pass list cannot be sent from', async () => {
  const a = await start()
  for (const f of two()) await a.upload(f)
  a.stop()
  const file = join(a.dir, 'state.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  saved.campuses.VSKP.passesAt -= 2 * 3600000
  writeFileSync(file, JSON.stringify(saved))
  const b = await start(a.dir)
  assert.match((await b.post('send', { count: 2 })).error, /more than an hour old/)
  await b.upload(two()[1])
  assert.equal((await b.sendNow()).ok, true)
  assert.equal(b.mails.length, 2)
  b.stop()
})

test('only test mode can be cleared, and it cannot take a big list', async () => {
  const real = await start()
  assert.equal((await real.post('clear')).ok, false)
  real.stop()
  const a = await start(undefined, undefined, true)
  const many = Array.from({ length: 11 }, (_, i) => reg('Person ' + i, 'p' + i + '@example.com', '+91-90000001' + String(i).padStart(2, '0')))
  assert.match((await a.upload(exportCsv(...many))).error, /at most 10/)
  await a.upload(readFileSync(new URL('./sample-registrations.csv', import.meta.url), 'utf8'))
  assert.deepEqual((await a.state()).people.map((p) => p.status), ['new', 'new', 'ask', 'fix'])
  await a.upload(passCsv())
  assert.match((await a.post('importFile')).filename, /^TEST-/)
  await a.post('clear')
  assert.equal((await a.state()).people.length, 0)
  a.stop()
})

test('wrong files and other web pages are refused', async () => {
  const a = await start()
  assert.match((await a.upload('PK-this-is-a-workbook')).error, /CSV UTF-8/)
  assert.match((await a.upload('a,b\n1,2\n')).error, /does not look like/)
  const forbidden = await new Promise((ok) => request(a.base + '/state', { headers: { host: 'evil.example' } }, (r) => ok(r.statusCode)).end())
  assert.equal(forbidden, 403)
  const cross = await fetch(a.base + '/send', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
  assert.equal(cross.status, 403)
  a.stop()
})

test.after(close)
