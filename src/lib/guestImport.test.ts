// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { getCampus } from './campus.ts'
import { checkGuestFile, parseCsv, templateCsv } from './guestImport.ts'

const HEAD = 'Name,Batch year,Mobile,School,Department,Course,Email,Spouse,Children,Parents,Parking,Accommodation'
const year = () => String(getCampus().minBatchYear + 1)
const line = (over: Partial<Record<string, string>> = {}) => {
  const v = { Name: 'Ravi Kumar', 'Batch year': year(), Mobile: '9876543210', School: '', Department: '', Course: '', Email: '', Spouse: '', Children: '', Parents: '', Parking: '', Accommodation: '', ...over }
  return HEAD.split(',').map((h) => v[h as keyof typeof v]).join(',')
}
const check = (...lines: string[]) => checkGuestFile([HEAD, ...lines].join('\r\n'))

describe('Parents column', () => {
  it('is optional: a file without it still works, and blank means 0', () => {
    expect(checkGuestFile('Name,Batch year,Mobile\r\nRavi Kumar,' + year() + ',9876543210').rows[0]!.guest).toMatchObject({ parents: 0 })
    expect(check(line()).rows[0]!.guest).toMatchObject({ parents: 0 })
  })
  it('takes 0 to 2 and refuses the rest', () => {
    expect(check(line({ Parents: '2' })).rows[0]!.guest).toMatchObject({ parents: 2 })
    for (const bad of ['3', '-1', '1.5', 'two']) expect(check(line({ Parents: bad })).rows[0]!.errors.join(' ')).toMatch(/Parents must be/)
  })
  it('is in the template', () => expect(templateCsv()).toContain('Parents'))
})

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, line breaks inside quotes, CRLF, BOM', () => {
    expect(parseCsv('﻿a,"b,1","c ""q"""\r\n"x\ny",2,3\r\n')).toEqual([['a', 'b,1', 'c "q"'], ['x\ny', '2', '3']])
  })
  it('picks tab or semicolon when that is what the first line uses', () => {
    expect(parseCsv('a\tb\tc\n1\t2\t3')).toEqual([['a', 'b', 'c'], ['1', '2', '3']])
    expect(parseCsv('a;b;c\n1;2;3')).toEqual([['a', 'b', 'c'], ['1', '2', '3']])
  })
  it('keeps a quote in the middle of a cell, and does not lose the last row without a newline', () => {
    expect(parseCsv('a,5" pipe\n1,2')).toEqual([['a', '5" pipe'], ['1', '2']])
  })
  it('never throws on rubbish', () => {
    for (const s of ['', '"', '""', '\n\n\n', ',,,,', '"unterminated,a\nb', '\r', '\u0000\u0001']) expect(() => parseCsv(s)).not.toThrow()
  })
})

describe('checkGuestFile', () => {
  it('accepts the template example and fills the defaults', () => {
    const r = check(line())
    expect(r.fileErrors).toEqual([])
    expect(r.rows[0]!.guest).toMatchObject({ name: 'Ravi Kumar', mobile: '9876543210', spouse: 'no', children: 0, parking: 'none', school: null, accommodation: null })
  })
  it('an empty template and a missing heading are file errors', () => {
    expect(checkGuestFile(templateCsv()).fileErrors[0]).toMatch(/no guests/)
    expect(checkGuestFile('Name,Mobile\nA B,9876543210').fileErrors[0]).toMatch(/Missing: Batch year/)
    expect(checkGuestFile('').fileErrors.length).toBe(1)
  })
  it('reads the mobile in the formats people type', () => {
    for (const m of ['+91 98765 43210', '09876543210', '919876543210', '0091 9876543210', '98765-43210', '(98765) 43210', '9876543210.0']) {
      expect(check(line({ Mobile: m })).rows[0]!.guest?.mobile, m).toBe('9876543210')
    }
  })
  it('refuses a mobile Excel mangled or one that is too short or has letters', () => {
    for (const m of ['9.87654E+09', '12345', '98765432101', 'abcdefghij', '+', "'9876543210", '987654321O']) expect(check(line({ Mobile: m })).rows[0]!.errors.length, m).toBe(1)
  })
  it('batch year must be 4 digits in the campus range', () => {
    expect(check(line({ 'Batch year': '99' })).rows[0]!.errors[0]).toMatch(/Batch year/)
    expect(check(line({ 'Batch year': String(getCampus().maxBatchYear + 1) })).rows[0]!.errors[0]).toMatch(/Batch year/)
    expect(check(line({ 'Batch year': '' })).rows[0]!.errors[0]).toMatch(/Batch year/)
  })
  it('spouse, children, parking, accommodation words', () => {
    const g = check(line({ Spouse: 'Y', Children: '3', Parking: '4-wheeler', Accommodation: 'maybe' })).rows[0]!.guest!
    expect(g).toMatchObject({ spouse: 'yes', children: 3, parking: 'four_wheeler', accommodation: 'maybe' })
    for (const bad of [{ Spouse: 'perhaps' }, { Children: '-1' }, { Children: '11' }, { Children: '2.5' }, { Parking: 'plane' }, { Accommodation: 'x' }]) expect(check(line(bad)).rows[0]!.errors.length, JSON.stringify(bad)).toBe(1)
  })
  it('rejects example rows, short names, bad emails, unknown schools', () => {
    for (const bad of [{ Name: 'Example Person' }, { Name: 'A' }, { Name: '' }, { Email: 'a@b' }, { Email: 'a b@c.d' }, { School: 'School of Nothing' }]) expect(check(line(bad)).rows[0]!.errors.length, JSON.stringify(bad)).toBeGreaterThan(0)
  })
  it('warns about the same mobile twice and keeps both', () => {
    const r = check(line(), line({ Name: 'Other Person' }))
    expect(r.rows.map((x) => !!x.guest)).toEqual([true, true])
    expect(r.rows[1]!.warnings[0]).toMatch(/row 2/)
  })
  it('skips blank lines and ignores unknown columns', () => {
    const r = checkGuestFile(HEAD + ',Notes\r\n' + line() + ',hello\r\n,,,,,,,,,,,\r\n')
    expect(r.rows.length).toBe(1)
    expect(r.ignored).toEqual(['Notes'])
  })
  it('counts too many rows as a file error', () => {
    const many = Array.from({ length: 10001 }, () => line()).join('\n')
    expect(checkGuestFile(HEAD + '\n' + many).fileErrors[0]).toMatch(/limit is 10000/)
  })
})

// Fuzz: random cells and random separators. Nothing may throw, and every row the phone accepts must satisfy what the server checks.
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32) }
describe('checkGuestFile fuzz', () => {
  it('never throws, and accepted rows pass the server rules', () => {
    const rand = rng(7)
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]!
    const junk = ['', ' ', 'x', '=1+1', '"', '""', ',', ';', '\t', '\n', 'null', '0', '9876543210', '+919876543210', '2008', '99999', 'Yes', 'no', '4-wheeler', 'a@b.co', 'Ravi Kumar', '‮', '💥', 'a\nb', '-1', '1e3', 'NaN', '  Ravi   Kumar  ']
    for (let i = 0; i < 1500; i++) {
      const sep = pick([',', ';', '\t'])
      const rows = [HEAD.split(',').join(sep)]
      for (let r = 0; r < 1 + Math.floor(rand() * 4); r++) rows.push(Array.from({ length: 11 }, () => { const j = pick(junk); return rand() < 0.3 ? '"' + j.replace(/"/g, '""') + '"' : j }).join(sep))
      const text = rows.join(pick(['\n', '\r\n', '\r']))
      const rep = checkGuestFile(text)
      for (const row of rep.rows) {
        const g = row.guest
        if (!g) continue
        expect(g.name.length).toBeGreaterThanOrEqual(2)
        expect(String(g.batchYear)).toMatch(/^\d{4}$/)
        expect(g.mobile).toMatch(/^\d{10}$/)
        expect(g.children).toBeGreaterThanOrEqual(0); expect(g.children).toBeLessThanOrEqual(10)
        expect(['no', 'yes', 'maybe']).toContain(g.spouse)
        expect(['none', 'two_wheeler', 'four_wheeler']).toContain(g.parking)
        expect(g.email === null || /^[^@\s]+@[^@\s]+$/.test(g.email)).toBe(true)
        expect(g.name).toBe(g.name.trim())
      }
    }
  })
})
