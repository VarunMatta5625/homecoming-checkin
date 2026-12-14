// Pass sender: upload the registrations and the app's pass list, then email each person their own QR once.
// Run from application/:  node --env-file=tools/mailer/.env tools/mailer/app.mjs   then open http://localhost:8790
// What was uploaded and what was sent is kept in tools/mailer/data/state.json (personal data, gitignored).
// Add the word test for a practice run: http://localhost:8791, its own data folder, at most 10 registrations, and a Clear button.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import QRCode from 'qrcode'
import { convert, parseCsv, toCsv, HEADERS } from '../guests/convert.mjs'
import { EMAIL, merge, readPassList, view } from './core.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const CAMPUSES = { VSKP: 'Visakhapatnam', BLR: 'Bengaluru', HYD: 'Hyderabad' }
const APP_URL = 'https://<PRODUCTION_HOST>'
// The date printed in the email until it is changed on the page. Each campus has its own.
const DATES = { VSKP: '12 December 2026', BLR: '5th December 2026', HYD: '12 December 2026' }
const DAY = 86400000
// The app's database can change after a download (replace, removal), so a send needs a pass list this recent.
const FRESH_PASS_LIST = 3600000

// ---------- Email ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const b64 = (data) => Buffer.from(data).toString('base64').replace(/.{76}/g, '$&\r\n')
const header = (s) => '=?UTF-8?B?' + Buffer.from(s.replace(/[\r\n]+/g, ' ')).toString('base64') + '?='
export const qrText = (g) => g.code.split('-')[0] + ':' + g.token
const qrPng = (g) => QRCode.toBuffer(qrText(g), { errorCorrectionLevel: 'M', width: 400, margin: 4 })
const link = (g) => APP_URL + '/pass#' + new URLSearchParams({ t: g.token, n: g.name, p: g.code })

const text = (g, o) => `Dear ${g.name},

Your pass for ${o.event}, ${o.date}.

Pass code: ${g.code}

Show the QR code in this email at the entrance. If you cannot see it, open your pass here:
${link(g)}
${o.note ? '\n' + o.note + '\n' : ''}`

export const html = (g, o, qrSrc) => `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;text-align:center;color:#1d1d1f;background:#ffffff">
<p style="margin:0;font-size:15px;font-weight:700;color:#007367">${esc(o.event)}</p>
<h1 style="margin:8px 0 4px;font-size:22px">${esc(g.name)}</h1>
<p style="margin:0 0 16px;color:#555">${esc(o.date)}</p>
<img src="${qrSrc}" width="260" height="260" alt="QR code for pass ${esc(g.code)}" style="display:block;margin:0 auto">
<p style="margin:12px 0 16px;font-size:22px;font-weight:700;letter-spacing:1px">${esc(g.code)}</p>
<p style="margin:0;color:#555">Show this QR code at the entrance. If you cannot see it, <a href="${esc(link(g))}">open your pass here</a>.</p>
${o.note ? '<p style="margin:16px 0 0;color:#555">' + esc(o.note) + '</p>' : ''}
</div>`

export async function message(to, g, o) {
  const part = (type, body, extra = []) => [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...extra, '', b64(body)].join('\r\n')
  return [
    'To: ' + to, 'Subject: ' + header(o.subject), 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="alt"', '',
    '--alt', part('text/plain; charset=UTF-8', text(g, o)),
    '--alt', 'Content-Type: multipart/related; boundary="rel"', '',
    '--rel', part('text/html; charset=UTF-8', html(g, o, 'cid:qr')),
    '--rel', part('image/png', await qrPng(g), ['Content-ID: <qr>', `Content-Disposition: inline; filename="${g.code}.png"`]),
    '--rel--', '--alt--', '',
  ].join('\r\n')
}

/** kind: 'refused' (this address failed), 'stop' (nothing was sent, stop the run), 'unsure' (it may have gone). */
const mailError = (kind, msg) => Object.assign(new Error(msg), { kind })

export function gmailSender(env) {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = env
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) return null
  return async (raw) => {
    const tok = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(30000),
      body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }),
    }).then((r) => r.json()).catch((e) => ({ error: e.message }))
    if (!tok.access_token) throw mailError('stop', 'Sign-in to Gmail failed: ' + (tok.error_description || tok.error))
    let res
    try {
      res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + tok.access_token, 'content-type': 'application/json' },
        body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
      })
    } catch (e) {
      throw mailError('unsure', 'No answer from Gmail: ' + e.message)
    }
    if (res.ok) return
    const why = res.status + ' ' + ((await res.json().catch(() => null))?.error?.message ?? res.statusText)
    if (res.status === 429 || res.status === 401 || res.status === 403) throw mailError('stop', 'Gmail stopped accepting mail: ' + why)
    throw mailError(res.status >= 500 ? 'unsure' : 'refused', why)
  }
}

// ---------- App ----------

export const TEST_LIMIT = 10

export function createApp({ dataDir, send, pause = 1000, test = false }) {
  mkdirSync(dataDir, { recursive: true })
  const file = join(dataDir, 'state.json')
  const blank = () => ({ people: [], passes: null, passesAt: null, pending: null, decisions: {}, resendOk: {}, sent: {} })
  const empty = () => ({ campuses: {}, sends: [], settings: { subject: 'Your GITAM Homecoming pass', note: '', cap: 1000 } })
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : empty()
  const save = () => { writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 }); renameSync(file + '.tmp', file) }
  const campus = (code) => {
    if (!Object.hasOwn(CAMPUSES, code)) throw new Error('Unknown campus')
    return (state.campuses[code] ??= blank())
  }
  // A send cut off by a crash or a closed window may or may not have gone: never repeat it by itself.
  for (const s of Object.values(state.campuses)) for (const r of Object.values(s.sent)) if (r.status === 'sending') r.status = 'check'
  let run = null

  // The city always comes from the campus whose database the codes came from, so the two cannot disagree.
  const dateOf = (code) => campus(code).date ?? DATES[code]
  const options = (code) => ({ subject: state.settings.subject, note: state.settings.note, event: 'Homecoming 2026 ' + CAMPUSES[code], date: dateOf(code) })
  const sentToday = () => (state.sends = state.sends.filter((t) => Date.now() - t < DAY)).length

  function upload(code, name, content) {
    const s = campus(code)
    if (content.startsWith('PK')) throw new Error('That is an Excel workbook. In Excel choose File, Save As, "CSV UTF-8", and upload the CSV.')
    const table = parseCsv(content)
    if (table[0]?.includes('pass_code')) {
      s.passes = readPassList(table)
      s.passesAt = Date.now()
      if (s.pending) {
        const waiting = view(s).people.filter((p) => p.status === 'waiting').map((p) => p.key)
        s.pending = waiting.length ? waiting : null
      }
      save()
      return 'Pass list loaded: ' + s.passes.length + ' guests in the ' + code + ' database.'
    }
    const { candidates } = convert(content)
    if (test && candidates.length > TEST_LIMIT) throw new Error('Test mode takes at most ' + TEST_LIMIT + ' registrations. This file has ' + candidates.length + '.')
    const incoming = candidates.map((c) => ({ name: c.p.Name, email: c.p.Email, mobile: c.p.Mobile, year: c.p.Year, going: !c.p.Status || c.p.Status === 'Going', reasons: c.reasons, row: c.row }))
    s.people = merge(s.people, incoming)
    save()
    return 'Registrations loaded: ' + incoming.length + ' rows from ' + name + '.'
  }

  async function sendAll(code, list) {
    const s = campus(code)
    const o = options(code)
    let failures = 0
    for (const g of list) {
      if (run.stopping) { run.note = 'Stopped.'; break }
      if (sentToday() >= state.settings.cap) { run.note = 'Daily limit of ' + state.settings.cap + ' reached. Press Send again tomorrow.'; break }
      const previous = s.sent[g.code]
      s.sent[g.code] = { token: g.token, email: g.email, name: g.name, status: 'sending', at: Date.now() }
      save()
      try {
        await send(await message(g.email, g, o))
        s.sent[g.code].status = 'sent'
        state.sends.push(Date.now())
        failures = 0
      } catch (e) {
        if (e.kind === 'stop') {
          if (previous) s.sent[g.code] = previous
          else delete s.sent[g.code]
          run.note = e.message
          save()
          break
        }
        Object.assign(s.sent[g.code], { status: e.kind === 'refused' ? 'failed' : 'check', error: e.message })
        if (e.kind !== 'refused') state.sends.push(Date.now())
        run.failed++
        failures++
      }
      run.done++
      save()
      if (failures >= 3) { run.note = 'Stopped after 3 failures in a row.'; break }
      await new Promise((ok) => setTimeout(ok, pause))
    }
    run.active = false
  }

  const actions = {
    upload: ({ campus: c, name, text: t }) => ({ message: upload(c, String(name), String(t)) }),
    decide: ({ campus: c, key, choice }) => {
      if (!['same', 'different'].includes(choice)) throw new Error('Unknown choice')
      campus(c).decisions[key] = choice
    },
    importFile: ({ campus: c }) => {
      const s = campus(c)
      if (!s.passesAt) throw new Error('First upload the pass list from the app, so people already there are left out.')
      if (s.pending) throw new Error('An import file is already waiting. Upload the new pass list first.')
      const fresh = view(s).people.filter((p) => p.status === 'new')
      if (!fresh.length) throw new Error('Nobody new to import.')
      s.pending = fresh.map((p) => p.key)
      return { filename: (test ? 'TEST-' : '') + 'import-' + c + '-' + fresh.length + '-new.csv', csv: toCsv(HEADERS, fresh.map((p) => p.row)) }
    },
    release: ({ campus: c }) => { campus(c).pending = null },
    // Only in test mode: the real record of who was sent what is never cleared from the page.
    clear: () => {
      if (!test) throw new Error('Clearing is only possible in test mode.')
      Object.assign(state, empty())
    },
    resolve: ({ campus: c, code, answer }) => {
      const s = campus(c)
      const pass = view(s).passes.find((p) => p.code === code)
      if (pass?.status === 'oldpass' && answer === 'newpass') s.resendOk[pass.token] = true
      else if (pass?.status === 'check' && answer === 'wassent') s.sent[code].status = 'sent'
      else if (pass?.status === 'check' && answer === 'resend') s.sent[code].status = 'failed'
      else throw new Error('That no longer applies. Reload the page.')
    },
    settings: ({ campus: c, subject, date, note, cap }) => {
      if (!String(subject).trim() || !String(date).trim()) throw new Error('Subject and date cannot be empty.')
      if (!Number.isInteger(cap) || cap < 1 || cap > 2000) throw new Error('Daily limit must be 1 to 2000.')
      campus(c).date = String(date).trim()
      state.settings = { subject: String(subject).trim(), note: String(note).trim(), cap }
    },
    test: async ({ campus: c, to }) => {
      if (!send) throw new Error('Gmail is not set up, so nothing can be sent.')
      if (!EMAIL.test(to)) throw new Error('Type your own email address.')
      const list = view(campus(c)).sendable.slice(0, 3)
      if (!list.length) throw new Error('There is no pass waiting to be sent.')
      for (const g of list) await send(await message(to, g, { ...options(c), subject: '[TEST] ' + state.settings.subject }))
      return { message: list.length + ' test email(s) sent to ' + to + '. No guest was emailed.' }
    },
    send: ({ campus: c, count }) => {
      if (!send) throw new Error('Gmail is not set up, so nothing can be sent.')
      if (Date.now() - campus(c).passesAt > FRESH_PASS_LIST) throw new Error('The pass list is more than an hour old. Download it again from the app and drop it here, then press Send.')
      const list = view(campus(c)).sendable
      if (!list.length || count !== list.length) throw new Error('The number does not match. ' + list.length + ' email(s) are waiting.')
      run = { campus: c, active: true, stopping: false, done: 0, total: list.length, failed: 0, note: '' }
      run.finished = sendAll(c, list).catch((e) => { run.active = false; run.note = e.message })
    },
    stop: () => { if (run) run.stopping = true },
  }

  const snapshot = (code) => {
    const s = campus(code)
    const v = view(s)
    return {
      test, passesAt: s.passesAt, guestsInDb: s.passes?.length ?? null, pending: s.pending?.length ?? 0,
      // Replace is only safe while nobody registered is in the database yet: it would give them all new codes.
      mayReplace: !Object.values(s.sent).some((r) => r.status !== 'failed') && !v.people.some((p) => p.status === 'pass' || p.status === 'cancelled'),
      people: v.people.map(({ key, name, email, year, status, reasons, twin }) => ({ key, name, email, year, status, reasons, twin })),
      passes: v.passes.map(({ code: c, name, email, status, error }) => ({ code: c, name, email, status, error })),
      sendable: v.sendable.length, settings: { ...state.settings, date: dateOf(code) }, sentToday: sentToday(), canSend: Boolean(send),
      run: run && { campus: run.campus, active: run.active, done: run.done, total: run.total, failed: run.failed, note: run.note },
    }
  }

  async function handle(req, res, port) {
    const reply = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
    const json = (status, data) => reply(status, 'application/json', JSON.stringify(data))
    try {
      // Only this machine's own page may talk to the sender (blocks other websites and DNS rebinding).
      const hosts = ['localhost:' + port, '127.0.0.1:' + port]
      if (!hosts.includes(req.headers.host)) return json(403, { error: 'Forbidden' })
      const url = new URL(req.url, 'http://x')
      const code = url.searchParams.get('campus') ?? 'VSKP'
      if (req.method === 'GET' && url.pathname === '/') return reply(200, 'text/html; charset=utf-8', readFileSync(join(here, 'page.html')))
      if (req.method === 'GET' && url.pathname === '/state') return json(200, snapshot(code))
      if (req.method === 'GET' && url.pathname === '/preview') {
        const g = view(campus(code)).sendable[0] ?? { code: 'GH26-XXXXX', token: 'example-token-example0', name: 'Guest Name' }
        return reply(200, 'text/html; charset=utf-8', html(g, options(code), 'data:image/png;base64,' + (await qrPng(g)).toString('base64')))
      }
      const action = url.pathname.slice(1)
      if (req.method !== 'POST' || !Object.hasOwn(actions, action)) return json(404, { error: 'Not found' })
      if (req.headers['content-type'] !== 'application/json' || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return json(403, { error: 'Forbidden' })
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        if ((size += chunk.length) > 12_000_000) return json(413, { error: 'That file is too big.' })
        chunks.push(chunk)
      }
      if (run?.active && action !== 'stop') throw new Error('Sending is running. Wait, or press Stop.')
      const out = await actions[action](JSON.parse(Buffer.concat(chunks).toString()))
      save()
      return json(200, out ?? {})
    } catch (e) {
      return json(400, { error: e.message })
    }
  }

  return {
    listen: (port) => {
      const server = createServer((req, res) => handle(req, res, server.address().port))
      return new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', () => ok(server)))
    },
    finished: () => run?.finished,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const send = gmailSender(process.env)
  const test = process.argv[2] === 'test'
  const dataDir = process.env.DATA_DIR || join(here, test ? 'test-data' : 'data')
  const server = await createApp({ dataDir, send, test }).listen(Number(process.env.PORT || (test ? 8791 : 8790)))
  console.log(`Pass sender${test ? ' (TEST MODE)' : ''}: http://localhost:${server.address().port}  (${send ? 'can send' : 'preview only'})`)
}
