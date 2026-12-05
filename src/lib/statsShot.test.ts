// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageCuts, shareOrSave } from './statsShot.ts'

const png = () => new File(['x'], 'stats-BLR-1315.png', { type: 'image/png' })
const phone = (share: () => Promise<void>) => Object.assign(navigator, { canShare: () => true, share })

afterEach(() => {
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
  vi.restoreAllMocks()
})

describe('pageCuts', () => {
  it('keeps a short view in one picture', () => {
    expect(pageCuts(500, [200], 700)).toEqual([[0, 500]])
  })
  it('cuts a long view where rows end, leaving nothing out', () => {
    expect(pageCuts(1500, [300, 650, 690, 1000, 1300], 700)).toEqual([[0, 690], [690, 1500]])
  })
  it('never gives a lone last row or padding a picture of its own', () => {
    expect(pageCuts(1520, [400, 700, 1390, 1500], 700)).toEqual([[0, 700], [700, 1520]])
  })
  it('cuts through when no row ends in a useful place', () => {
    expect(pageCuts(1000, [100], 700)).toEqual([[0, 700], [700, 1000]])
  })
})

describe('shareOrSave', () => {
  it('hands the pictures to the share menu, with no text', async () => {
    const share = vi.fn(async () => {})
    phone(share)
    const files = [png()]
    expect(await shareOrSave(files)).toBe('shared')
    expect(share).toHaveBeenCalledWith({ files })
  })
  it('says nothing when the person closes the menu, and asks for another tap when the browser wants one', async () => {
    phone(() => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })))
    expect(await shareOrSave([png()])).toBe('cancelled')
    phone(() => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })))
    expect(await shareOrSave([png()])).toBe('blocked')
  })
  it('saves the pictures where files cannot be shared', async () => {
    URL.createObjectURL = () => 'blob:x'
    URL.revokeObjectURL = () => {}
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(await shareOrSave([png(), png()])).toBe('saved')
    expect(click).toHaveBeenCalledTimes(2)
  })
})
