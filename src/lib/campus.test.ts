// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CAMPUS, getCampus, setCampus } from './campus.ts'

beforeEach(() => setCampus(DEFAULT_CAMPUS))

describe('setCampus', () => {
  it('keeps what the server sent', () => {
    setCampus({ code: 'BLR', name: 'Bengaluru', eventName: 'Homecoming 2026', securityStep: true, minBatchYear: 1990, maxBatchYear: 2025, schools: ['School of Law'], venue: 'Hall' })
    expect(getCampus()).toMatchObject({ code: 'BLR', name: 'Bengaluru', securityStep: true, minBatchYear: 1990, maxBatchYear: 2025, schools: ['School of Law'], venue: 'Hall' })
  })
  it('falls back to the defaults for anything missing or malformed, so a bad row cannot blank the app', () => {
    setCampus({ code: 'XYZ' as never, schools: [] as string[], minBatchYear: NaN, maxBatchYear: 1 })
    expect(getCampus()).toMatchObject({ code: 'VSKP', securityStep: false, minBatchYear: DEFAULT_CAMPUS.minBatchYear, maxBatchYear: DEFAULT_CAMPUS.maxBatchYear })
    expect(getCampus().schools.length).toBeGreaterThan(0)
  })
  it('ignores nothing at all', () => {
    setCampus({ code: 'HYD', name: 'Hyderabad' })
    setCampus(null)
    expect(getCampus().code).toBe('HYD')
  })
  it('security is off unless the server says so', () => {
    setCampus({ securityStep: 'yes' as never })
    expect(getCampus().securityStep).toBe(false)
  })
})
