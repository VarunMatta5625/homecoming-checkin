// One-off dashboard: emails a sample Homecoming invitation with a VSKP test-pass QR to the addresses you type.
// Run from application/:  node --env-file=tools/mailer/.env tools/mailer/server.mjs
// Local only (tools/ is gitignored). The pass tokens are live VSKP database tokens.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import QRCode from 'qrcode'

const PORT = Number(process.env.PORT || 8790)
const SUBJECT = 'Invitation: GITAM Homecoming, 12 December 2026'
const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env
const CAN_SEND = Boolean(GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_REFRESH_TOKEN)

// Same pass list as test-passes/vskp-passes.pdf: pass_code, qr_token, lead_name are the first three columns.
const PASSES = readFileSync(new URL('../../test-passes/vskp-guests.csv', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.match(/^"?([^",]+)"?,"?([^",]+)"?,"?([^",]+)"?/))
  .filter(Boolean)
  .map(([, code, token, name]) => ({ code, name, payload: code.split('-')[0] + ':' + token }))

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const qrPng = (pass) => QRCode.toBuffer(pass.payload, { errorCorrectionLevel: 'M', width: 400, margin: 4 })

const text = (p) => `You are invited to GITAM Homecoming, 12 December 2026 (Visakhapatnam campus).

Pass for: ${p.name}
Pass code: ${p.code}

Show the QR code in this email at the entrance. If it cannot be scanned, give the pass code.

This is a test invitation.`

const html = (p, qrSrc) => `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;text-align:center;color:#1d1d1f;background:#ffffff">
<p style="margin:0;font-size:13px;letter-spacing:2px;color:#007367">GITAM HOMECOMING</p>
<h1 style="margin:8px 0 4px;font-size:24px">You are invited</h1>
<p style="margin:0 0 16px;color:#555">12 December 2026 &middot; Visakhapatnam campus</p>
<img src="${qrSrc}" width="260" height="260" alt="QR code for pass ${esc(p.code)}" style="display:block;margin:0 auto">
<p style="margin:12px 0 0;font-size:22px;font-weight:700;letter-spacing:1px">${esc(p.code)}</p>
<p style="margin:4px 0 16px;font-size:16px">${esc(p.name)}</p>
<p style="margin:0;color:#555">Show this QR code at the entrance. If it cannot be scanned, give the pass code.</p>
<p style="margin:16px 0 0;font-size:12px;color:#999">This is a test invitation.</p>
</div>`

const b64 = (data) => Buffer.from(data).toString('base64').replace(/.{76}/g, '$&\r\n')

async function message(to, pass) {
  const part = (type, body, extra = []) => [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...extra, '', b64(body)].join('\r\n')
  return [
    'To: ' + to,
    'Subject: ' + SUBJECT,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="alt"',
    '',
    '--alt',
    part('text/plain; charset=UTF-8', text(pass)),
    '--alt',
    'Content-Type: multipart/related; boundary="rel"',
    '',
    '--rel',
    part('text/html; charset=UTF-8', html(pass, 'cid:qr')),
    '--rel',
    part('image/png', await qrPng(pass), ['Content-ID: <qr>', `Content-Disposition: inline; filename="${pass.code}.png"`]),
    '--rel--',
    '--alt--',
    '',
  ].join('\r\n')
}

async function send(to, pass) {
  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  }).then((r) => r.json())
  if (!tok.access_token) throw new Error('Sign-in to Gmail failed: ' + (tok.error_description || tok.error))
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + tok.access_token, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(await message(to, pass)).toString('base64url') }),
  })
  if (!res.ok) throw new Error(res.status + ' ' + ((await res.json().catch(() => null))?.error?.message ?? res.statusText))
}

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitation sender</title>
<style>
body{font:15px -apple-system,Segoe UI,Roboto,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;color:#1d1d1f}
textarea{width:100%;box-sizing:border-box;height:120px;font:14px ui-monospace,monospace;padding:10px;border:1px solid #ccc;border-radius:8px}
table{width:100%;border-collapse:collapse;margin:12px 0}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #eee}
button{font:inherit;font-weight:600;padding:10px 20px;border:0;border-radius:8px;background:#007367;color:#fff;cursor:pointer}button:disabled{background:#bbb;cursor:default}
.note{background:#fff6e0;padding:10px 12px;border-radius:8px}.bad{color:#b00020}.ok{color:#007367}
iframe{width:100%;height:560px;border:1px solid #eee;border-radius:8px}
</style>
<h1>Invitation sender</h1>
<p class="note" id="mode"></p>
<label for="emails">Email addresses, one per line (up to <span id="max"></span>)</label>
<textarea id="emails" placeholder="you@example.com"></textarea>
<p class="bad" id="warn" role="alert"></p>
<table><thead><tr><th>Email</th><th>Pass</th><th>Name on pass</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table>
<button id="go" disabled>Send</button>
<h2>Preview</h2>
<iframe id="preview" title="Email preview" src="/preview"></iframe>
<script>
const \$ = (id) => document.getElementById(id)
let cfg, list = [], busy = false
const cell = (tr, t) => { const td = tr.insertCell(); td.textContent = t; return td }
function draw() {
  const typed = \$('emails').value.split(/[\\s,;]+/).filter(Boolean).map((e) => e.toLowerCase())
  const all = [...new Set(typed)]
  const bad = all.filter((e) => !new RegExp(cfg.email).test(e))
  list = all.filter((e) => !bad.includes(e))
  const over = list.length > cfg.passes.length
  \$('warn').textContent = (bad.length ? 'Not an email address: ' + bad.join(', ') + '. ' : '') + (over ? 'Only ' + cfg.passes.length + ' passes. Remove ' + (list.length - cfg.passes.length) + '.' : '')
  \$('rows').replaceChildren()
  list.slice(0, cfg.passes.length).forEach((e, i) => { const tr = \$('rows').insertRow(); cell(tr, e); cell(tr, cfg.passes[i].code); cell(tr, cfg.passes[i].name); cell(tr, '') })
  \$('go').disabled = !cfg.canSend || !list.length || over || bad.length > 0
  \$('go').textContent = 'Send ' + list.length + (list.length === 1 ? ' email' : ' emails')
}
\$('emails').oninput = () => { if (!busy) draw() }
\$('go').onclick = async () => {
  if (!confirm('Send ' + list.length + ' real email(s)?')) return
  busy = true; \$('go').disabled = true; \$('emails').readOnly = true
  for (let i = 0; i < list.length; i++) {
    const td = \$('rows').rows[i].cells[3]; td.textContent = 'Sending…'
    const r = await fetch('/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to: list[i], index: i }) }).then((x) => x.json()).catch((e) => ({ error: e.message }))
    td.textContent = r.error ? 'Failed: ' + r.error : 'Sent'; td.className = r.error ? 'bad' : 'ok'
    await new Promise((ok) => setTimeout(ok, 500))
  }
  busy = false; \$('emails').readOnly = false; \$('go').disabled = false
}
fetch('/config').then((r) => r.json()).then((c) => {
  cfg = c; \$('max').textContent = c.passes.length
  \$('mode').textContent = c.canSend ? 'Live: Send delivers real email from your Gmail account.' : 'Preview only: Gmail credentials are not set, so Send is off.'
  draw()
})
</script>`

const reply = (res, status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
const json = (res, status, data) => reply(res, status, 'application/json', JSON.stringify(data))

createServer(async (req, res) => {
  try {
    // Only this machine's own page may talk to the sender (blocks other websites and DNS rebinding).
    const hosts = ['localhost:' + PORT, '127.0.0.1:' + PORT]
    if (!hosts.includes(req.headers.host)) return json(res, 403, { error: 'Forbidden' })
    if (req.method === 'GET' && req.url === '/') return reply(res, 200, 'text/html; charset=utf-8', PAGE)
    if (req.method === 'GET' && req.url === '/config') return json(res, 200, { canSend: CAN_SEND, email: EMAIL.source, passes: PASSES.map(({ code, name }) => ({ code, name })) })
    if (req.method === 'GET' && req.url === '/preview') return reply(res, 200, 'text/html; charset=utf-8', html(PASSES[0], 'data:image/png;base64,' + (await qrPng(PASSES[0])).toString('base64')))
    if (req.method === 'POST' && req.url === '/send') {
      if (req.headers['content-type'] !== 'application/json' || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return json(res, 403, { error: 'Forbidden' })
      if (!CAN_SEND) return json(res, 400, { error: 'Gmail credentials are not set' })
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 1000) return json(res, 413, { error: 'Too large' })
      }
      const { to, index } = JSON.parse(body)
      if (typeof to !== 'string' || !EMAIL.test(to) || !PASSES[index]) return json(res, 400, { error: 'Bad email or pass number' })
      await send(to, PASSES[index])
      return json(res, 200, { ok: true })
    }
    json(res, 404, { error: 'Not found' })
  } catch (e) {
    json(res, 500, { error: e.message })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Invitation sender: http://localhost:${PORT}  (${PASSES.length} passes, ${CAN_SEND ? 'can send' : 'preview only'})`))

export { message, PASSES }
