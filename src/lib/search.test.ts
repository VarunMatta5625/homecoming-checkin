import { describe, expect, it } from 'vitest'
import { matchesQuery } from './search.ts'

const p = (name: string, passCode = 'GH26-AMHDG') => ({ nameLc: name.toLowerCase(), passCode })

describe('matchesQuery', () => {
  it('an empty search matches everyone', () => {
    expect(matchesQuery(p('Ravi Kumar'), '')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), '   ')).toBe(true)
  })
  it('matches part of a name, in any case', () => {
    expect(matchesQuery(p('Ravi Kumar'), 'RAVI')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), 'umar')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), 'sita')).toBe(false)
  })
  it('does not mind extra spaces, or the order of the words', () => {
    expect(matchesQuery(p('Ravi Kumar'), '  ravi   kumar ')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), 'kumar ravi')).toBe(true)
    expect(matchesQuery(p('Ravi Teja Kumar'), 'ravi kumar')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), 'ravi sita')).toBe(false)
  })
  it('does not mind accents or a non-breaking space', () => {
    expect(matchesQuery(p('Zoë Müller'), 'zoe muller')).toBe(true)
    expect(matchesQuery(p('Zoe Muller'), 'zoë')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar'), 'ravi kumar')).toBe(true)
  })
  it('finds a pass code typed with or without the dash, once it is 4 characters or more', () => {
    expect(matchesQuery(p('Ravi Kumar', 'GH26-AMHDG'), 'gh26-amhdg')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar', 'GH26-AMHDG'), 'gh26amhdg')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar', 'GH26-AMHDG'), 'amhdg')).toBe(true)
    expect(matchesQuery(p('Ravi Kumar', 'GH26-AMHDG'), 'amh')).toBe(false)
  })
  it('treats punctuation as plain text, not as a pattern', () => {
    for (const q of ['.*', '(', '[', '\\', '%', '_', '^', '$', '?']) expect(matchesQuery(p('Ravi Kumar'), q)).toBe(false)
    expect(matchesQuery(p("D'Souza Anne-Marie"), "d'souza")).toBe(true)
    expect(matchesQuery(p('Anne-Marie Lee'), 'anne-marie')).toBe(true)
  })
})
