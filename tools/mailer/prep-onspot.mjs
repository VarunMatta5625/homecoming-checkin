// One-off, 5 Dec 2026: send the 84 Bengaluru on-spot guests their pass with the pass sender. Sends nothing itself.
// Run from application/:  node tools/mailer/prep-onspot.mjs "/path/to/fresh pass-list.csv"
// Reads tools/guests/blr-onspot-84.csv (the on-spot SQL result), writes two files into tools/guests/send-onspot/
// and checks with the sender's own rules, in a throwaway folder, that exactly those 84 would be sent.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { close, parseCsv, toCsv } from '../guests/convert.mjs'
import { createApp } from './app.mjs'

// Mistyped on the day. The second address is the one an earlier pass was mailed to.
const REPAIRS = { 'GH26-XXXXX': 'person@example.com', 'GH26-YYYYY': 'person@example.com' }
const guests = join(dirname(fileURLToPath(import.meta.url)), '../guests')
const out = join(guests, 'send-onspot')
const table = (path) => {
  const text = readFileSync(path, 'utf8')
  return parseCsv(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
}
const fail = (message) => { throw new Error(message) }

let tmp
let server
try {
  const input = process.argv[2] ?? fail('Give the pass list: node tools/mailer/prep-onspot.mjs <pass-list.csv>')
  const [head, ...rows] = table(join(guests, 'blr-onspot-84.csv'))
  const people = rows.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
  for (const p of people) p.email = REPAIRS[p.pass_code] ?? p.email

  const [passHead, ...passRows] = table(input)
  const at = (name) => (passHead.indexOf(name) >= 0 ? passHead.indexOf(name) : fail('Not the pass list from the app: no ' + name + ' column'))
  const code = at('pass_code'), email = at('email')
  const wanted = new Set(people.map((p) => p.pass_code))
  const mine = passRows.filter((r) => wanted.has(r[code])).map((r) => (REPAIRS[r[code]] ? r.with(email, REPAIRS[r[code]]) : r))
  if (mine.length !== wanted.size) fail('The pass list has ' + mine.length + ' of the ' + wanted.size + ' on-spot passes. Download a new one from the app (Bengaluru).')

  const registrations = toCsv(
    ['Name', 'Year', 'Mobile', 'institute_name', 'Stream', 'Course', 'Email', 'Is your spouse accompanying you to the event?', 'How many children will be accompanying you?', 'Do you need a parking space on the campus?', 'Do you need assistance with Oncampus accommodation (paid)?'],
    people.map((p) => [p.lead_name, p.batch_year, p.mobile.replace('+91', ''), p.school, '', p.course, p.email, '', '', '', '']),
  )
  const passes = toCsv(passHead, mine)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, '1-registrations.csv'), registrations, { mode: 0o600 })
  writeFileSync(join(out, '2-pass-list.csv'), passes, { mode: 0o600 })

  // Dry run: the app is given no way to send.
  tmp = mkdtempSync(join(tmpdir(), 'onspot-'))
  server = await createApp({ dataDir: tmp, send: null }).listen(0)
  const url = 'http://127.0.0.1:' + server.address().port
  const host = { host: '127.0.0.1:' + server.address().port }
  for (const [name, text] of [['1-registrations.csv', registrations], ['2-pass-list.csv', passes]]) {
    const res = await fetch(url + '/upload', { method: 'POST', headers: { 'content-type': 'application/json', ...host }, body: JSON.stringify({ campus: 'BLR', name, text }) })
    if (!res.ok) fail((await res.json()).error)
  }
  const state = await (await fetch(url + '/state?campus=BLR')).json()
  const count = {}
  for (const p of state.passes) count[p.status] = (count[p.status] ?? 0) + 1
  console.log('Dry run: ' + state.sendable + ' of ' + wanted.size + ' would be sent', count)
  if (state.sendable !== wanted.size) fail('Not all would be sent. Do not send yet.')
  console.log('Drop these two files into the sender:')
  console.log(join(out, '1-registrations.csv'))
  console.log(join(out, '2-pass-list.csv'))
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally {
  server?.close()
  server?.closeAllConnections()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  await close()
}
