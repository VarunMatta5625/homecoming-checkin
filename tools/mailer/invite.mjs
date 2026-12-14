// One-off invitation mail (no QR pass) to the people listed in an .xlsx, one message each.
// Run from application/:  node --env-file=tools/mailer/.env tools/mailer/invite.mjs [list.xlsx]   then open http://localhost:8792
// Skips yellow rows and rows marked Sent. What it sent is kept in data/invite-sent.json, so a rerun never mails anyone twice.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gmailSender } from './app.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const LOG = join(here, 'data/invite-sent.json')
const SUBJECT = 'Invitation - Homecoming 2026 Visakhapatnam | 12th December 2026'

// Sheet columns: A name, C remark, D "Sent" mark, E email. Yellow in any of them holds the row back.
const READ = `
import openpyxl, json, re, sys
ws = openpyxl.load_workbook(sys.argv[1])['Non-Teaching Staff']
out = []
for i, r in enumerate(ws.iter_rows(min_row=2, max_col=5), 2):
    name, note, mark, mail = (str(r[k].value or '').strip() for k in (0, 2, 3, 4))
    if not name: continue
    found = re.findall(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}', mail)
    yellow = any(c.fill.fill_type == 'solid' and c.fill.fgColor.rgb == 'FFFFFF00' for c in r)
    why = 'yellow' if yellow else 'marked Sent' if mark.lower() == 'sent' else 'no email' if not found else 'more than one email' if len(found) > 1 else ''
    out.append({'row': i, 'name': name, 'note': note, 'email': found[0].lower() if found else '', 'why': why})
print(json.dumps(out))
`

const INTRO = [
  'We are delighted to invite you to **Homecoming 2026 in Visakhapatnam,** organized by the Directorate of External Relations. Homecoming is GITAM’s annual alumni reunion aimed at deepening GITAM’s bond with its alumni and bringing the alumni community closer.',
  'Your presence at the event will mean a lot to us.',
]
const OUTRO = [
  'The event will be graced by **Shri. Sribharat Mathukumilli**, MP for Visakhapatnam and President of GITAM, and we are presenting alumni awards this time.',
  'Looking forward to having you at the event.\nThank you!',
]
const AGENDA = `2:30 PM - Registrations
3:00 PM - Departmental Visits
4:00 PM - Carnival, Sports & Innovation Expo
5:00 PM - High Tea
6:00 PM - Inaugural & Leadership Address
6:30 PM - Alumni Awards & Vizag Chapter Update
7:00 PM - Cultural Performances
8:15 PM - Dinner & Conclusion`

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const para = (s) => '<p>' + esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>') + '</p>'

// Sender's signature, as on the original invitation.
const SIGNATURE = ['Organiser Name', 'Directorate of External Relations', 'CAO, Visakhapatnam', 'M +91 90000 00000', 'www.gitam.edu']
const SOCIAL = {
  linkedin: 'https://www.linkedin.com/school/gitam-deemed-university',
  instagram: 'https://www.instagram.com/gitamdeemeduniversity/',
  youtube: 'https://www.youtube.com/gitamdeemeduniversity',
  facebook: 'https://www.facebook.com/gitamdeemeduniversity',
  x: 'https://x.com/GITAMUniversity',
}
const IMAGES = { poster: 'invite-poster.jpg', ...Object.fromEntries(Object.keys(SOCIAL).map((k) => [k, 'sig-' + k + '.png'])) }
const mime = (id) => (IMAGES[id].endsWith('.png') ? 'image/png' : 'image/jpeg')
const picture = (id) => readFileSync(join(here, 'data', IMAGES[id]))

const signature = (src) => `<p style="margin:24px 0 0;color:#000;line-height:1.4"><b style="font-size:18px;color:#007367">${SIGNATURE[0]}</b><br><b>${SIGNATURE[1]}<br>${SIGNATURE[2]}</b></p>
<p style="margin:8px 0;line-height:1.4"><b>M</b> <a href="tel:+910000000000">+91 90000 00000</a><br><a href="https://www.gitam.edu/" style="color:#000">www.gitam.edu</a></p>
<p>${Object.entries(SOCIAL).map(([k, url]) => `<a href="${url}" style="margin-right:6px"><img src="${src(k)}" width="26" height="26" alt="${k}"></a>`).join('')}</p>`

export const html = (name, src) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#222">
${para('Dear ' + name + ',')}${INTRO.map(para).join('')}<p><b><u>Event Schedule:</u></b></p>
<img src="${src('poster')}" width="600" alt="${esc('Agenda, 12 December 2026. ' + AGENDA.replace(/\n/g, '; '))}" style="display:block;width:100%;max-width:600px;height:auto">
${OUTRO.map(para).join('')}${signature(src)}</div>`

const text = (name) => ['Dear ' + name + ',', ...INTRO, 'Event Schedule:\n' + AGENDA, ...OUTRO, SIGNATURE.join('\n')].join('\n\n').replace(/\*\*/g, '')

const b64 = (data) => Buffer.from(data).toString('base64').replace(/.{76}/g, '$&\r\n')
const part = (type, body, extra = []) => [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...extra, '', b64(body)].join('\r\n')
const message = (to, name, subject) => [
  'To: ' + to, 'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="alt"', '',
  '--alt', part('text/plain; charset=UTF-8', text(name)),
  '--alt', 'Content-Type: multipart/related; boundary="rel"', '',
  '--rel', part('text/html; charset=UTF-8', html(name, (id) => 'cid:' + id)),
  ...Object.keys(IMAGES).flatMap((id) => ['--rel', part(mime(id), picture(id), [`Content-ID: <${id}>`, `Content-Disposition: inline; filename="${IMAGES[id]}"`])]),
  '--rel--', '--alt--', '',
].join('\r\n')

const XLSX = process.argv[2] || join(homedir(), 'Downloads/Invitations - HC2026.xlsx')
const PORT = 8792

// Read again every time, so a corrected sheet shows up on reload and nobody already mailed is offered again.
function readList() {
  const rows = JSON.parse(execFileSync('python3', ['-I', '-c', READ, XLSX], { encoding: 'utf8' }))
  const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, 'utf8')) : {}
  const seen = new Set()
  for (const r of rows) {
    if (r.why) continue
    if (log[r.email]) r.why = log[r.email].status === 'sent' ? 'sent from this page' : log[r.email].status + ': check the Gmail Sent folder'
    else if (seen.has(r.email)) r.why = 'duplicate address'
    seen.add(r.email)
  }
  return { rows, log }
}

const send = gmailSender(process.env)
let busy = false

async function sendTo(emails) {
  const { rows, log } = readList()
  const todo = rows.filter((r) => !r.why && emails.includes(r.email))
  if (!todo.length || todo.length !== emails.length) throw new Error('The list has changed. Reload the page.')
  const save = () => writeFileSync(LOG, JSON.stringify(log, null, 1), { mode: 0o600 })
  let done = 0
  let failures = 0
  for (const r of todo) {
    // Written before sending: a send cut off half way is never repeated by itself.
    log[r.email] = { name: r.name, status: 'unsure', at: new Date().toISOString() }
    save()
    try {
      await send(message(r.email, r.name, SUBJECT))
      log[r.email].status = 'sent'
      done++
      failures = 0
    } catch (e) {
      if (e.kind === 'stop') {
        delete log[r.email]
        save()
        throw new Error(done + ' sent, then stopped. ' + e.message)
      }
      Object.assign(log[r.email], { status: e.kind === 'refused' ? 'failed' : 'unsure', error: e.message })
      failures++
    }
    save()
    if (failures >= 3) break
    await new Promise((ok) => setTimeout(ok, 1000))
  }
  return done + ' of ' + todo.length + ' sent.' + (done < todo.length ? ' See the list for the rest.' : '')
}

const actions = {
  test: async ({ to }) => {
    if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) throw new Error('Type one email address.')
    await send(message(to, 'Ranjana', '[TEST] ' + SUBJECT))
    return 'Test sent to ' + to + '.'
  },
  send: ({ emails }) => sendTo(emails),
}

const server = createServer(async (req, res) => {
  const reply = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
  const json = (status, data) => reply(status, 'application/json', JSON.stringify(data))
  try {
    // Only this machine's own page may use the sender (blocks other websites and DNS rebinding).
    if (!['localhost:' + PORT, '127.0.0.1:' + PORT].includes(req.headers.host)) return json(403, { error: 'Forbidden' })
    if (req.method === 'GET' && req.url === '/') return reply(200, 'text/html; charset=utf-8', readFileSync(join(here, 'invite-page.html')))
    if (req.method === 'GET' && req.url === '/state') {
      return json(200, { subject: SUBJECT, rows: readList().rows, canSend: Boolean(send), preview: html('(name)', (id) => `data:${mime(id)};base64,${picture(id).toString('base64')}`) })
    }
    const action = req.url.slice(1)
    if (req.method !== 'POST' || !Object.hasOwn(actions, action)) return json(404, { error: 'Not found' })
    if (req.headers['content-type'] !== 'application/json' || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return json(403, { error: 'Forbidden' })
    let body = ''
    for await (const chunk of req) if ((body += chunk).length > 100000) return json(413, { error: 'Too big' })
    if (!send) throw new Error('Gmail is not set up. Start with --env-file=tools/mailer/.env')
    if (busy) throw new Error('Sending is already running. Wait for it to finish.')
    busy = true
    try {
      return json(200, { message: await actions[action](JSON.parse(body)) })
    } finally {
      busy = false
    }
  } catch (e) {
    return json(400, { error: e.message })
  }
})
server.listen(PORT, '127.0.0.1', () => console.log('Invitation sender: http://localhost:' + PORT))
