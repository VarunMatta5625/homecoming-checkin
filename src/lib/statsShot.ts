/**
 * Turns what the Stats screen is showing into pictures that can be sent from the phone's share menu. A long view becomes
 * several pictures: chat apps shrink a very tall photo until its numbers cannot be read.
 */

/** Where to cut a tall picture: as close under `max` as a row or card ends. Returns [top, bottom] pairs. */
export function pageCuts(height: number, breaks: number[], max: number): [number, number][] {
  const pages: [number, number][] = []
  const ends = [...breaks].sort((a, b) => a - b)
  let top = 0
  // A little over `max` stays on one page, so a lone row never gets a picture to itself.
  while (height - top > max + 150) {
    // A break in the upper part of the page would leave it mostly empty: cut through instead.
    const end = ends.filter((b) => b > top + max / 2 && b <= top + max).pop() ?? top + max
    pages.push([top, end])
    top = end
  }
  pages.push([top, height])
  return pages
}

const HEAD = 64
const SCALE = 2

/** `node` is drawn as it is on screen, under a title and an "as of" line. */
export async function statsImages(node: HTMLElement, title: string, sub: string, fileName: string): Promise<File[]> {
  // Loaded on first use, so scanning never pays for it. The service worker keeps it for use without signal.
  const { domToCanvas } = await import('modern-screenshot')
  // While this class is on, controls, device warnings and any list of names are hidden (stats.css).
  node.classList.add('shooting')
  try {
    const background = getComputedStyle(document.body).backgroundColor
    // The app font is set inside the page, not on <body>: take it and the text colour from what is being drawn.
    const text = getComputedStyle(node)
    const box = node.getBoundingClientRect()
    const breaks = [...node.querySelectorAll('.st-card, .st-tiles, .sm-line, .sm-year, .sm-parts li, .st-card .stack > *, tr')].map((e) => e.getBoundingClientRect().bottom - box.top)
    const shot = await domToCanvas(node, {
      scale: SCALE,
      backgroundColor: background,
      // The icons point at a sprite outside this node and would come out blank.
      filter: (n) => !(n instanceof SVGElement && n.querySelector('use')),
    })
    const files: File[] = []
    // Nothing but padding follows the last card, so it must not get a picture of its own.
    const height = breaks.length ? Math.min(box.height, Math.max(...breaks) + 20) : box.height
    const cuts = pageCuts(height, breaks, box.width * 2.4)
    for (const [i, [top, bottom]] of cuts.entries()) {
      const canvas = document.createElement('canvas')
      canvas.width = shot.width
      canvas.height = Math.round((HEAD + bottom - top) * SCALE)
      const g = canvas.getContext('2d')!
      g.fillStyle = background
      g.fillRect(0, 0, canvas.width, canvas.height)
      g.fillStyle = text.color
      g.font = '700 ' + 18 * SCALE + 'px ' + text.fontFamily
      g.fillText(title, 16 * SCALE, 28 * SCALE, canvas.width - 32 * SCALE)
      g.font = '400 ' + 13 * SCALE + 'px ' + text.fontFamily
      g.globalAlpha = 0.7
      g.fillText(sub + (cuts.length > 1 ? ' · ' + (i + 1) + ' of ' + cuts.length : ''), 16 * SCALE, 50 * SCALE, canvas.width - 32 * SCALE)
      g.globalAlpha = 1
      const h = Math.round((bottom - top) * SCALE)
      g.drawImage(shot, 0, Math.round(top * SCALE), shot.width, h, 0, HEAD * SCALE, shot.width, h)
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
      if (!blob) throw new Error('This phone could not make the picture')
      files.push(new File([blob], fileName + (cuts.length > 1 ? '-' + (i + 1) : '') + '.png', { type: 'image/png' }))
    }
    return files
  } finally {
    node.classList.remove('shooting')
  }
}

/**
 * Opens the phone's share menu with the pictures, or saves them where a browser cannot share files.
 * 'blocked' means the browser wants a fresh tap (making the pictures took too long): call again from that tap.
 */
export async function shareOrSave(files: File[]): Promise<'shared' | 'saved' | 'cancelled' | 'blocked'> {
  if (navigator.canShare?.({ files })) {
    try {
      // Files only: some apps drop the picture when text comes with it.
      await navigator.share({ files })
      return 'shared'
    } catch (e) {
      const name = (e as Error).name
      if (name === 'AbortError') return 'cancelled'
      if (name === 'NotAllowedError') return 'blocked'
      throw e
    }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f)
    const a = document.createElement('a')
    a.href = url
    a.download = f.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  return 'saved'
}
