// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { toCsv } from './guestImport.ts'

const cell = (v: unknown) => toCsv(['h'], [[v]]).split('\r\n')[1]

describe('toCsv formula guard', () => {
  it('prefixes text a spreadsheet would run as a formula', () => {
    for (const bad of ['=1+1', '@SUM(A1)', '+cmd|x', '-2+3', '\tx', '=HYPERLINK("http://e.test","x")']) {
      expect(cell(bad).replace(/^"/, '')).toMatch(/^'/)
    }
  })
  it('leaves phone numbers and plain text alone', () => {
    expect(cell('+91 98765 43210')).toBe('+91 98765 43210')
    expect(cell('-5')).toBe('-5')
    expect(cell('Asha Rao')).toBe('Asha Rao')
    expect(cell(null)).toBe('')
  })
  it('quotes commas, quotes and line breaks', () => {
    expect(cell('a,"b"')).toBe('"a,""b"""')
    expect(cell('a\nb')).toBe('"a\nb"')
  })
})
