// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fields } from './guestImport.ts'

/** The PDF guide is built by scripts/build_guest_guide.py. It lists the template's columns, so it must not drift from fields(). */
describe('guest list guide', () => {
  const py = readFileSync('scripts/build_guest_guide.py', 'utf8')
  it('lists every template column with its example', () => {
    for (const f of fields()) expect(py, f.header).toContain('("' + f.header + '", "' + (f.required ? 'Required' : 'Optional') + '"')
    for (const f of fields()) expect(py, f.header + ' example').toContain('"' + f.example + '")')
  })
  it('says how many columns there are', () => {
    expect(py).toContain('of the ' + fields().length + ' columns')
  })
})
