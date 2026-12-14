// Who is who, and who still needs a pass. Pure functions: no files, no network.
export const norm = (s) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const mail = (s) => (s ?? '').trim().toLowerCase()
export const EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/
const mobile10 = (s) => (s ?? '').replace(/\D/g, '').slice(-10)
export const personKey = (p) => mail(p.email) + '|' + norm(p.name)

/** The app's pass list (already split into cells). The app puts ' before text a spreadsheet could run as a formula. */
export function readPassList(table) {
  const head = table[0] ?? []
  const need = ['pass_code', 'qr_token', 'lead_name', 'mobile', 'email']
  const at = Object.fromEntries(need.map((h) => [h, head.indexOf(h)]))
  const missing = need.filter((h) => at[h] < 0)
  if (missing.length) throw new Error('This is not the app\'s pass list. Missing columns: ' + missing.join(', '))
  return table.slice(1).filter((r) => r.some((c) => c.trim())).map((r, i) => {
    const get = (h) => (r[at[h]] ?? '').replace(/^'/, '').trim()
    const g = { code: get('pass_code'), token: get('qr_token'), name: get('lead_name'), email: get('email'), mobile: get('mobile') }
    if (!/^[A-Z0-9]{2,6}-[A-Z0-9]{5}$/.test(g.code) || !/^[A-Za-z0-9_-]{16,64}$/.test(g.token))
      throw new Error('Row ' + (i + 2) + ' of the pass list has a damaged pass code or QR token. Download it again and do not edit it.')
    return g
  })
}

/** Adds an export to what was uploaded before. A corrected row replaces the row that needed fixing. */
export function merge(old, incoming) {
  const out = [...old]
  for (const p of incoming) {
    let i = out.findIndex((o) => personKey(o) === personKey(p))
    if (i < 0) i = out.findIndex((o) => o.reasons.length && ((o.email && mail(o.email) === mail(p.email)) || (norm(o.name) === norm(p.name) && o.year === p.year)))
    if (i < 0) out.push(p)
    else out[i] = p
  }
  return out
}

/** Name words without titles, so "Mr. Rao Asha" and "Asha Rao" compare. */
const words = (n) => (n ?? '').toLowerCase().replace(/\b(mr|mrs|ms|miss|dr)\b\.?/g, ' ').split(/[^\p{L}]+/u).filter(Boolean).sort()

/** Might be one person registered twice. Only ever a question for the organiser, never decided here. */
function sameHuman(a, b) {
  if (mail(a.email) === mail(b.email)) return true
  const x = words(a.name), y = words(b.name)
  const phone = mobile10(a.mobile)
  if (phone && phone === mobile10(b.mobile)) return x.some((w) => w.length > 2 && y.includes(w))
  // Without a shared phone: the same full name in the same year. A single name counts only when no phone can tell them apart.
  return x.length > (phone && mobile10(b.mobile) ? 1 : 0) && x.join() === y.join() && a.year === b.year
}

/** Sorts every registered person, and every pass belonging to one, into what has to happen next. */
export function view(s) {
  const guests = s.passes ?? []
  const namesPerEmail = new Map()
  for (const p of s.people) {
    if (!namesPerEmail.has(mail(p.email))) namesPerEmail.set(mail(p.email), new Set())
    namesPerEmail.get(mail(p.email)).add(norm(p.name))
  }
  const byOwnEmail = (p) => guests.filter((g) => mail(p.email) && mail(g.email) === mail(p.email) && (norm(g.name) === norm(p.name) || namesPerEmail.get(mail(p.email)).size === 1))
  const byMobile = (p) => guests.filter((g) => mobile10(p.mobile) && mobile10(g.mobile) === mobile10(p.mobile) && norm(g.name) === norm(p.name))

  const people = []
  for (const p of s.people) {
    const key = personKey(p)
    const choice = s.decisions[key]
    const own = byOwnEmail(p)
    const twin = people.find((q) => !q.reasons.length && q.status !== 'notgoing' && sameHuman(p, q))
    const found = own.length ? own : choice === 'different' ? [] : byMobile(p)
    let status
    if (choice === 'same') status = 'same'
    else if (!own.length && twin && !choice) status = 'ask'
    else if (found.length) status = p.going ? 'pass' : 'cancelled'
    else if (p.reasons.length) status = 'fix'
    else if (!p.going) status = 'notgoing'
    else if (s.pending?.includes(key)) status = 'waiting'
    else status = 'new'
    people.push({ ...p, key, status, codes: status === 'pass' || status === 'cancelled' ? found.map((g) => g.code) : [], twin: status === 'ask' ? { name: twin.name, email: twin.email } : null })
  }

  const passes = []
  for (const g of guests) {
    const linked = people.filter((p) => p.codes.includes(g.code))
    if (!linked.length) continue // not from a registration upload: test guests, on-spot guests
    const record = s.sent[g.code]
    const current = record && record.token === g.token ? record.status : null
    const hadOld = Object.entries(s.sent).some(([code, r]) => r.token !== g.token && r.status !== 'failed' && mail(r.email) === mail(g.email) && norm(r.name) === norm(g.name))
    let status
    if (current === 'sent' || current === 'check') status = current
    else if (current === 'sending') status = 'check'
    else if (linked.every((p) => p.status === 'cancelled')) status = 'cancelled'
    else if (linked.some((p) => p.codes.length > 1)) status = 'double'
    else if (!EMAIL.test(g.email)) status = 'noemail'
    else if (hadOld && !s.resendOk[g.token]) status = 'oldpass'
    else status = current === 'failed' ? 'failed' : 'ready'
    passes.push({ code: g.code, token: g.token, name: g.name, email: g.email, status, error: record?.error ?? null })
  }
  return { people, passes, sendable: passes.filter((p) => p.status === 'ready' || p.status === 'failed') }
}
