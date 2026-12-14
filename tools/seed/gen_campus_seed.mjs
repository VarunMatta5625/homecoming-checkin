// Generates the fake guests for each campus: one SQL file per campus (supabase/campus/) and one CSV per campus for the
// printable test passes (test-passes/, gitignored). All data is FAKE. Run: node scripts/gen_campus_seed.mjs
// The repo is public, so real addresses never live in it. With scripts/people.local.json (gitignored) the SQL goes to
// supabase/campus.local/ (gitignored) with the real people; without it, or with --placeholders, supabase/campus/ gets example.com addresses.
// Names start with the campus letter: B for Bengaluru, H for Hyderabad, V for Visakhapatnam. Same output every run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const peopleFile = join(root, 'scripts', 'people.local.json')
const real = !process.argv.includes('--placeholders') && existsSync(peopleFile)
/** { "hubIssuer": "https://<hub>.supabase.co/auth/v1", "dev": {"email","name"}, "admins": {"blr": "...", "hyd": "...", "vskp": "..."} } */
const people = real ? JSON.parse(readFileSync(peopleFile, 'utf8')) : null
const outDir = join(root, 'supabase', real ? 'campus.local' : 'campus')
mkdirSync(outDir, { recursive: true })

const CAMPUSES = {
  blr: {
    code: 'BLR', name: 'Bengaluru', letter: 'B', mobilePrefix: '91', security: true,
    admin: { email: 'blr.admin@example.com', name: 'BLR Admin' },
    first: ['Ben', 'Bantu', 'Balu', 'Bhavya', 'Bindu', 'Bharat', 'Bobby', 'Bhanu', 'Bala', 'Bhuvan', 'Bina', 'Basant', 'Bhargav', 'Brinda', 'Bunty', 'Bhoomi', 'Babita', 'Bijoy', 'Bharati', 'Bhaskar'],
    last: ['Babu', 'Bhat', 'Bose', 'Balaji', 'Bhandari', 'Banerjee', 'Bhatia', 'Bajaj', 'Basu', 'Bagchi'],
  },
  hyd: {
    code: 'HYD', name: 'Hyderabad', letter: 'H', mobilePrefix: '92', security: false,
    admin: { email: 'hyd.admin@example.com', name: 'HYD Admin' },
    first: ['Hari', 'Harsha', 'Hema', 'Himesh', 'Harini', 'Hemanth', 'Hasini', 'Harish', 'Hiranya', 'Hanif', 'Heera', 'Haritha', 'Hrithik', 'Hansika', 'Havish', 'Hetal', 'Harshini', 'Hemant', 'Hamsa', 'Hitesh'],
    last: ['Hegde', 'Hussain', 'Hota', 'Hiremath', 'Hari', 'Hasan', 'Hooda', 'Hegde', 'Harsha', 'Honnavar'],
  },
  vskp: {
    code: 'VSKP', name: 'Visakhapatnam', letter: 'V', mobilePrefix: '93', security: false,
    admin: { email: 'vskp.admin@example.com', name: 'VSKP Admin' },
    first: ['Venkat', 'Vamsi', 'Vani', 'Varun', 'Vijay', 'Vidya', 'Vikas', 'Vasu', 'Vennela', 'Vinay', 'Vaishnavi', 'Vishal', 'Vedant', 'Vimala', 'Vivek', 'Varsha', 'Vinod', 'Vandana', 'Venu', 'Vyshnavi'],
    last: ['Varma', 'Vemuri', 'Vallabhaneni', 'Vasireddy', 'Vellanki', 'Velpula', 'Vajrala', 'Vuppala', 'Vanga', 'Vadlamudi'],
  },
}
const HUB_ISSUER = people?.hubIssuer ?? 'https://hub.example.com/auth/v1'
const DEV = people?.dev ?? { email: 'dev@example.com', name: 'Dev' }

// Spouse and kids for guest i (0..19): every mix, including a few big parties.
const SPOUSE = ['yes', 'no', 'maybe', 'yes', 'yes', 'no', 'yes', 'maybe', 'no', 'yes']
const KIDS = [2, 0, 1, 3, 0, 2, 1, 0, 3, 1, 0, 2, 1, 0, 2, 3, 0, 1, 2, 0]
const SCHOOLS = ['School of Technology', 'School of Science', 'School of Business', 'School of Pharmacy', 'School of Law', 'School of Architecture', 'GITAM Dental College']
// One course per school, in the same order as SCHOOLS.
const COURSES = [['B.Tech', 'Computer Science'], ['M.Sc', 'Physics'], ['MBA', 'Marketing'], ['B.Pharm', 'Pharmaceutics'], ['LL.B', 'Corporate Law'], ['B.Arch', 'Architecture'], ['BDS', 'Dentistry']]
const PARKING = ['four_wheeler', 'two_wheeler', 'none']

// A small fixed random generator, so the pass codes and QR tokens are the same on every run.
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
const TOKEN_CHARS = 'ABCDEFGHJKMNPQRSTVWXYZabcdefghjkmnpqrstvwxyz23456789-_'
const pick = (r, chars, n) => Array.from({ length: n }, () => chars[Math.floor(r() * chars.length)]).join('')
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'"

const seen = new Set()
const csvRows = []
mkdirSync(join(root, 'supabase', 'campus'), { recursive: true })
mkdirSync(join(root, 'test-passes'), { recursive: true })

for (const [key, c] of Object.entries(CAMPUSES)) {
  const r = rng(c.letter.charCodeAt(0) * 7919)
  const guests = []
  for (let i = 0; i < 20; i++) {
    let passCode
    do passCode = 'GH26-' + pick(r, CODE_CHARS, 5)
    while (seen.has(passCode))
    seen.add(passCode)
    const [course, department] = COURSES[i % SCHOOLS.length]
    const mobile = '+' + c.mobilePrefix + '00000' + String(i + 1).padStart(5, '0')
    guests.push({
      id: key + '-guest-' + String(i + 1).padStart(2, '0'),
      passCode,
      qrToken: pick(r, TOKEN_CHARS, 22),
      name: c.first[i] + ' ' + c.last[(i * 3) % c.last.length],
      batchYear: 1990 + ((i * 7) % 33),
      school: SCHOOLS[i % SCHOOLS.length],
      department, course,
      mobile, last4: mobile.slice(-4),
      email: (c.first[i] + String(i + 1)).toLowerCase() + '@example.invalid',
      spouse: SPOUSE[i % SPOUSE.length],
      kids: KIDS[i],
      parking: PARKING[i % PARKING.length],
    })
  }

  const rows = guests.map((g) => '  (' + [q(g.passCode), q(g.qrToken), q(g.name), g.batchYear, q(g.school), q(g.department), q(g.course), q(g.last4), q(g.spouse) + '::ynm', g.kids, q(g.parking) + '::parking_type'].join(', ') + ')')
  const contacts = guests.map((g) => '  (' + [q(g.passCode), q(g.mobile), q(g.email)].join(', ') + ')')

  const sql = [
    '-- ' + c.name + ' (' + c.code + '): campus settings, the people who can sign in, and 20 FAKE guests whose names start with ' + c.letter + '.',
    '-- Run ONCE, after setup_all.sql, in a separate paste (setup_all.sql adds the dev role, which must be committed before it is used).',
    '-- Generated by scripts/gen_campus_seed.mjs. Never load this on a campus that holds real guests.',
    '',
    'update event_settings set campus_code = ' + q(c.code) + ', campus_name = ' + q(c.name) + ', security_step = ' + c.security + ', hub_issuer = ' + q(HUB_ISSUER) + ';',
    ...(c.security ? ["update counters set active = true where kind = 'security';"] : []),
    '',
    'insert into staff_users (email, display_name, role, active) values',
    "  (" + q(DEV.email) + ", " + q(DEV.name) + ", 'dev', true),",
    "  (" + q(people?.admins?.[key] ?? c.admin.email) + ", " + q(c.admin.name) + ", 'admin', true)",
    'on conflict (email) do nothing;',
    '',
    'insert into parties (id, pass_code, qr_token, lead_name, batch_year, school, department, course, mobile_last4, spouse, children, parking)',
    'select gen_random_uuid(), v.pass_code, v.qr_token, v.lead_name, v.batch_year, v.school, v.department, v.course, v.last4, v.spouse, v.kids, v.parking',
    'from (values',
    rows.join(',\n'),
    ') as v (pass_code, qr_token, lead_name, batch_year, school, department, course, last4, spouse, kids, parking)',
    'on conflict (pass_code) do nothing;',
    '',
    'insert into party_contacts (party_id, mobile, email)',
    'select p.id, v.mobile, v.email from (values',
    contacts.join(',\n'),
    ') as v (pass_code, mobile, email) join parties p on p.pass_code = v.pass_code',
    'on conflict (party_id) do nothing;',
    '',
  ].join('\n')
  writeFileSync(join(outDir, key + '.sql'), sql)

  const head = 'pass_code,qr_token,lead_name,batch_year,school,department,course,mobile_last4,spouse,children,party_size,parking'
  const lines = guests.map((g) => [g.passCode, g.qrToken, g.name, g.batchYear, g.school, g.department, g.course, g.last4, g.spouse, g.kids, 1 + (g.spouse === 'no' ? 0 : 1) + g.kids, g.parking].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','))
  if (real) writeFileSync(join(root, 'test-passes', key + '-guests.csv'), [head, ...lines].join('\n') + '\n')
  csvRows.push(key + ': ' + guests.length + ' guests')
}
console.log(csvRows.join('\n'))
