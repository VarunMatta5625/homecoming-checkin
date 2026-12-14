// Android names its cameras "camera N, facing back" (older Chrome: "camera2 N, ..."), and the lowest back number is the
// main one. Asking only for 'environment' can hand over the telephoto lens, which is zoomed and cannot focus on a pass
// held up close. Other label styles (iOS, laptops) give an empty list, so the browser keeps choosing there.
// Labels are readable only once camera permission is granted.
export async function backCameras(): Promise<string[]> {
  try {
    const back = (await navigator.mediaDevices.enumerateDevices()).flatMap((d) => {
      const m = d.kind === 'videoinput' ? /^camera2? (\d+), facing back$/i.exec(d.label) : null
      return m ? [{ n: Number(m[1]), id: d.deviceId }] : []
    })
    return back.sort((a, b) => a.n - b.n).map((c) => c.id)
  } catch {
    return []
  }
}

/** The saved camera while the phone still has it, otherwise the main one. */
export const pickCamera = (back: string[], saved: string | null): string | null => (saved && back.includes(saved) ? saved : (back[0] ?? null))

/**
 * Opens a camera and checks it stayed open. On some phones a lens opened right after another one is released comes back as an
 * already ended track (a black picture) without any error, so look again after a short wait and try again, then give up.
 */
export async function openStaying(open: () => Promise<void>, isLive: () => boolean, tries = 3, settleMs = 400): Promise<void> {
  for (let i = 0; i < tries; i++) {
    await open()
    await new Promise((r) => setTimeout(r, settleMs))
    if (isLive()) return
  }
  throw new Error('The camera would not stay open')
}

/** A video that shows a live camera: the track is running and frames have arrived (an ended track reports 2 by 2). */
export const showsLiveCamera = (video: HTMLVideoElement): boolean => {
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0]
  return track?.readyState === 'live' && video.videoWidth > 2
}
