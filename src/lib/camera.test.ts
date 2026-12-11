import { afterEach, describe, expect, it, vi } from 'vitest'
import { backCameras, pickCamera } from './camera'

const cams = (...labels: string[]) =>
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => labels.map((label) => ({ kind: 'videoinput', label, deviceId: label })) } })

afterEach(() => vi.unstubAllGlobals())

describe('backCameras', () => {
  it('puts the main (lowest) back camera first, not the first listed (a telephoto on some phones)', async () => {
    cams('camera 1, facing front', 'camera 4, facing back', 'camera 3, facing back', 'camera 0, facing back')
    expect(await backCameras()).toEqual(['camera 0, facing back', 'camera 3, facing back', 'camera 4, facing back'])
    cams('camera2 2, facing back', 'camera2 0, facing back')
    expect((await backCameras())[0]).toBe('camera2 0, facing back')
  })

  it('leaves the choice to the browser for other labels or no permission yet', async () => {
    cams('Back Camera', 'Back Telephoto Camera')
    expect(await backCameras()).toEqual([])
    cams('', '')
    expect(await backCameras()).toEqual([])
  })

  it('keeps the saved camera only while the phone still has it', () => {
    expect(pickCamera(['a', 'b'], 'b')).toBe('b')
    expect(pickCamera(['a', 'b'], 'gone')).toBe('a')
    expect(pickCamera([], 'b')).toBeNull()
  })
})
