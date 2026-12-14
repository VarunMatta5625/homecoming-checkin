// Called by 7-verify.sh. Exits 1 if anything differs that was not meant to.
import { readFileSync } from 'node:fs'

const [c, src, out] = process.argv.slice(2)
const read = (path) => JSON.parse(readFileSync(path, 'utf8').split('\n').find((l) => l.startsWith('{')))
// Names in the target are turned back into the names they had on the campus's own project.
const back = (text) => text.replace(new RegExp('sheet_reader_' + c, 'g'), 'sheet_reader').replace(new RegExp('sheet_' + c + '\\b', 'g'), 'sheet')
  .replace(new RegExp('\\b' + c + '\\.', 'g'), 'public.')
const readTarget = (name) => JSON.parse(back(readFileSync(`${out}/${c}-${name}.json`, 'utf8').split('\n').find((l) => l.startsWith('{'))))
const live = { ...read(src + '/live-inventory.json'), ...read(src + '/live-fingerprint.json') }
const target = { ...readTarget('target-inventory'), ...readTarget('target-fingerprint') }
const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const problems = []

// What is meant to differ: spike_whoami is left behind, every function gets its own search_path, signed-out loses the schema.
delete live.functions['public.spike_whoami()']
for (const [name, f] of Object.entries(target.functions)) {
  const want = 'search_path=' + c + ', extensions'
  if (!f.config || f.config.length !== 1 || f.config[0] !== want) problems.push(`function ${name}: config ${JSON.stringify(f.config)}`)
  if (f.anon) problems.push(`function ${name}: the signed-out role can run it`)
}
const bare = (fns) => Object.fromEntries(Object.entries(fns).map(([k, { config, ...f }]) => [k, f]))
const usage = target.schema_usage
if (usage[`anon ${c}`] !== false || usage[`authenticated ${c}`] !== true) problems.push('schema usage: ' + JSON.stringify(usage))
// Check constraints come back from a restore with fewer brackets.
const loose = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.replace(/[()]/g, '')]))
const triggers = (t) => [...(t ?? [])].sort()

const parts = {
  data: [live.data, target.data], tables: [live.tables, target.tables], functions: [bare(live.functions), bare(target.functions)],
  views: [live.views, target.views], policies: [live.policies, target.policies], grants: [live.grants, target.grants],
  indexes: [live.indexes, target.indexes], enums: [live.enums, target.enums], sequences: [live.sequences, target.sequences],
  triggers: [triggers(live.triggers), triggers(target.triggers)], content: [live.content, target.content],
  constraints: [loose(live.constraints), loose(target.constraints)], column_grants: [live.column_grants, target.column_grants],
}
for (const [part, [a, b]] of Object.entries(parts)) {
  if (a !== undefined && a !== null && same(a, b)) continue
  const keys = a && b && typeof a === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k] ?? null, b[k] ?? null)) : []
  problems.push(`${part} differs: ${keys.slice(0, 8).join(', ')}`)
}
const rows = Object.values(live.tables).reduce((n, t) => n + t.rows, 0)
if (problems.length) {
  console.log(c.toUpperCase() + ': NOT THE SAME\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log(`${c.toUpperCase()}: same as the live backup (${Object.keys(parts).length} parts, ${rows} rows, ${Object.keys(target.functions).length} functions)`)
