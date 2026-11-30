// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { AdminUser } from '../backend/types.ts'
import { checkUserList, userTemplateCsv } from './userImport.ts'

const admin = { email: 'boss@x.com', role: 'admin' as const }
const people: AdminUser[] = [
  { email: 'old@x.com', name: 'Old', role: 'staff', active: true },
  { email: 'off@x.com', name: 'Off', role: 'volunteer', active: false },
  { email: 'dev@x.com', name: 'Dev', role: 'dev', active: true },
]

describe('checkUserList', () => {
  it('reads a headed CSV and sorts people into new, update and same', () => {
    const r = checkUserList('Email,Name,Role\nNew@X.com,New Person,staff\nold@x.com,Old,staff\noff@x.com,,volunteer\nold2@x.com,,', people, admin)
    expect(r.lines.map((l) => [l.email, l.kind, l.role])).toEqual([
      ['new@x.com', 'new', 'staff'], ['old@x.com', 'same', 'staff'], ['off@x.com', 'update', 'volunteer'], ['old2@x.com', 'new', 'volunteer'],
    ])
  })
  it('accepts a headerless paste, with tabs from a sheet', () => {
    const r = checkUserList('a@x.com\tAnn\tadmin\nb@x.com', [], admin)
    expect(r.lines.map((l) => [l.email, l.name, l.role, l.line])).toEqual([['a@x.com', 'Ann', 'admin', 1], ['b@x.com', '', 'volunteer', 2]])
  })
  it('names each bad row and counts the heading row', () => {
    const r = checkUserList('Email,Name,Role\nnope,,\nA@x.com,,boss\nc@x.com,,\nC@x.com,,', [], admin)
    expect(r.lines.map((l) => l.error)).toEqual([
      '“nope” is not an email address.', 'The role “boss” must be volunteer, staff, admin or dev.', undefined, 'This email is in the list twice.',
    ])
    expect(r.lines[0]!.line).toBe(2)
  })
  it('keeps devs for devs and stops people changing their own role', () => {
    expect(checkUserList('z@x.com,,dev', [], admin).lines[0]!.error).toMatch(/Only a dev/)
    expect(checkUserList('dev@x.com,,staff', people, admin).lines[0]!.error).toMatch(/Only a dev/)
    expect(checkUserList('z@x.com,,dev', [], { email: 'me@x.com', role: 'dev' }).lines[0]!.kind).toBe('new')
    expect(checkUserList('boss@x.com,,volunteer', [], admin).lines[0]!.error).toMatch(/own role/)
  })
  it('accepts a template heading with a note, capitals in roles, and skips the # row', () => {
    const r = checkUserList(userTemplateCsv('Bengaluru') + 'ann@x.com,Ann,ADMIN\r\nbob@x.com,Bob,Staff\r\n', [], admin)
    expect(r.lines.map((l) => [l.email, l.role, l.line])).toEqual([['ann@x.com', 'admin', 3], ['bob@x.com', 'staff', 4]])
    expect(userTemplateCsv('Bengaluru')).toMatch(/Adding people to Bengaluru/)
  })
  it('reads every way a template can come back: CSV, tab paste from a sheet, semicolons, Excel BOM and CRLF', () => {
    const rows = ['ann@x.com,Ann,admin', 'bob@x.com,Bob,staff']
    const note = '# Adding people to Bengaluru. Role is volunteer, staff or admin; leave it empty.'
    const head = ['Email', 'Name', 'Role (volunteer, staff or admin)']
    const variants: Record<string, string> = {
      csvQuoted: userTemplateCsv('Bengaluru') + rows.join('\r\n'),
      tsvWithNote: [note, head.join('\t'), ...rows.map((r) => r.replaceAll(',', '\t'))].join('\n'),
      tsvHeaderOnly: [head.join('\t'), ...rows.map((r) => r.replaceAll(',', '\t'))].join('\n'),
      tsvNoHeader: rows.map((r) => r.replaceAll(',', '\t')).join('\n'),
      semicolons: [head.join(';'), ...rows.map((r) => r.replaceAll(',', ';'))].join('\r\n'),
      bomCrlf: String.fromCharCode(0xfeff) + ['Email,Name,"Role (volunteer, staff or admin)"', ...rows].join('\r\n') + '\r\n',
    }
    for (const [name, text] of Object.entries(variants)) {
      const r = checkUserList(text, [], admin)
      expect(r.lines.map((l) => [l.email, l.name, l.role, l.error]), name).toEqual([['ann@x.com', 'Ann', 'admin', undefined], ['bob@x.com', 'Bob', 'staff', undefined]])
    }
  })
  it('keeps a name with a comma when the paste is tab separated', () => {
    expect(checkUserList('a@x.com\tRao, Ann\tstaff', [], admin).lines[0]).toMatchObject({ email: 'a@x.com', name: 'Rao, Ann', role: 'staff' })
  })
  it('refuses an empty list and one over the limit', () => {
    expect(checkUserList('  \n', [], admin).fileErrors).toHaveLength(1)
    expect(checkUserList(Array.from({ length: 501 }, (_, i) => 'p' + i + '@x.com').join('\n'), [], admin).fileErrors[0]).toMatch(/limit is 500/)
  })
})
