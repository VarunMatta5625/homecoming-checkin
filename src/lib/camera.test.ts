import { afterEach, describe, expect, it, vi } from 'vitest'
import { backCameras, openStaying, pickCamera, showsLiveCamera } from './camera'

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

describe('openStaying', () => {
  it('opens once when the camera is live', async () => {
    const open = vi.fn(async () => {})
    await openStaying(open, () => true, 3, 0)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens again when the track comes back ended (black picture, no error)', async () => {
    const open = vi.fn(async () => {})
    let live = false
    open.mockImplementation(async () => {
      live = open.mock.calls.length >= 2
    })
    await openStaying(open, () => live, 3, 0)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('gives up after the last try, so the caller can fall back to the main camera', async () => {
    const open = vi.fn(async () => {})
    await expect(openStaying(open, () => false, 3, 0)).rejects.toThrow('would not stay open')
    expect(open).toHaveBeenCalledTimes(3)
  })

  it('passes on an error from opening', async () => {
    await expect(openStaying(async () => { throw new Error('busy') }, () => true, 3, 0)).rejects.toThrow('busy')
  })
})

describe('showsLiveCamera', () => {
  const video = (readyState: string, videoWidth: number) =>
    ({ videoWidth, srcObject: { getVideoTracks: () => [{ readyState }] } }) as unknown as HTMLVideoElement
  it('is true only for a running track with frames', () => {
    expect(showsLiveCamera(video('live', 768))).toBe(true)
    expect(showsLiveCamera(video('ended', 2))).toBe(false)
    expect(showsLiveCamera(video('live', 2))).toBe(false)
    expect(showsLiveCamera({ videoWidth: 768, srcObject: null } as unknown as HTMLVideoElement)).toBe(false)
  })
})
