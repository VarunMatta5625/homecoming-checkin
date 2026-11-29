import type { AdminUser } from '../backend/types.ts'
import { parseCsv, toCsv } from './guestImport.ts'
import type { Role } from './types.ts'

export const MAX_USERS = 500
const ROLES: Role[] = ['volunteer', 'staff', 'admin', 'dev']
/** The first row says which campus the people go to and what the roles are; checkUserList skips rows that start with #. */
export const userTemplateCsv = (campusName: string) =>
  toCsv(['# Adding people to ' + campusName + '. Role is volunteer, staff or admin (any capitals); leave it empty for volunteer. Delete this row if you like.'], [['Email', 'Name', 'Role (volunteer, staff or admin)']])

export interface UserLine {
  /** Line in the pasted text or file, counting the heading row. */
  line: number
  email: string
  name: string
  role: Role
  error?: string
  /** What importing does for this line. Only for lines without an error. */
  kind?: 'new' | 'update' | 'same'
}

export interface UserReport {
  lines: UserLine[]
  fileErrors: string[]
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')

/**
 * Reads a pasted list or a CSV: Email, Name, Role per row (a heading row is optional; Name and Role are optional).
 * Checks it the way the server will, so every problem shows before anything is sent. Nobody is ever switched off by an import.
 */
export function checkUserList(text: string, existing: AdminUser[], me: { email: string; role: Role }): UserReport {
  // Line numbers are the row's place in the pasted text, so they match the sheet. Empty rows and # notes are skipped.
  const table = parseCsv(text)
    .map((cells, i) => ({ cells, line: i + 1 }))
    .filter((r) => r.cells.some((c) => c.trim() !== '') && !r.cells[0]!.trim().startsWith('#'))
  if (!table.length) return { lines: [], fileErrors: ['There is nothing in the list.'] }
  // A heading may carry a note after the word, such as "Role (volunteer, staff or admin)": only the start counts.
  const first = table[0]!.cells.map(squash)
  const hasHead = first.some((h) => h.startsWith('email'))
  const col = (name: string, fallback: number) => (hasHead ? first.findIndex((h) => h.startsWith(name)) : fallback)
  const ci = { email: col('email', 0), name: col('name', 1), role: col('role', 2) }
  const body = hasHead ? table.slice(1) : table
  if (!body.length) return { lines: [], fileErrors: ['There are no people under the headings.'] }
  if (body.length > MAX_USERS) return { lines: [], fileErrors: ['The list has ' + body.length + ' people. The limit is ' + MAX_USERS + ' at a time: split it.'] }

  const byEmail = new Map(existing.map((u) => [u.email.toLowerCase(), u]))
  const seen = new Set<string>()
  const lines = body.map(({ cells, line }): UserLine => {
    const get = (k: number) => (k >= 0 ? (cells[k] ?? '').trim() : '')
    const email = get(ci.email).toLowerCase()
    const name = get(ci.name).replace(/\s+/g, ' ')
    const roleText = get(ci.role).toLowerCase()
    const bad = (error: string): UserLine => ({ line, email, name, role: 'volunteer', error })
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(email ? '“' + email + '” is not an email address.' : 'The email is missing.')
    if (seen.has(email)) return bad('This email is in the list twice.')
    seen.add(email)
    const role = (roleText || 'volunteer') as Role
    if (!ROLES.includes(role)) return bad('The role “' + roleText + '” must be volunteer, staff, admin or dev.')
    const old = byEmail.get(email)
    if (me.role !== 'dev' && (role === 'dev' || old?.role === 'dev')) return bad('Only a dev can add or change a dev.')
    if (email === me.email.toLowerCase() && role !== me.role) return bad('You can’t change your own role here.')
    const same = old && old.active && old.role === role && (!name || name === old.name)
    return { line, email, name, role, kind: !old ? 'new' : same ? 'same' : 'update' }
  })
  return { lines, fileErrors: [] }
}
