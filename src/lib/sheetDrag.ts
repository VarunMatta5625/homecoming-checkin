import { useEffect, type RefObject } from 'react'

const CLOSE_PX = 110
const CLOSE_SPEED = 0.6 // px per ms

/**
 * Swipe a bottom sheet down to close it. On a touch screen the drag starts anywhere on the sheet as long as its
 * content is scrolled to the top, so a long list still scrolls normally. With a mouse it starts from the handle or the title bar.
 */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const scroller = () => (el.querySelector('.sheet-scroll') as HTMLElement | null) ?? el
    let startY = 0
    let startT = 0
    let dy = 0
    let eligible = false
    let dragging = false

    const begin = (y: number, target: EventTarget | null, atTopOnly: boolean) => {
      startY = y
      startT = Date.now()
      dy = 0
      dragging = false
      const inBar = target instanceof Element && !!target.closest('.grab, .sheet-top')
      eligible = inBar || (atTopOnly && scroller().scrollTop <= 0)
    }
    const move = (y: number): boolean => {
      if (!eligible) return false
      dy = y - startY
      if (!dragging) {
        if (dy < 8 || scroller().scrollTop > 0) return false
        dragging = true
        el.style.transition = 'none'
      }
      el.style.transform = 'translateY(' + Math.max(0, dy) + 'px)'
      return true
    }
    const end = () => {
      if (!dragging) return
      dragging = false
      const speed = dy / Math.max(1, Date.now() - startT)
      el.style.transition = 'transform .18s ease-out'
      if (dy > CLOSE_PX || speed > CLOSE_SPEED) {
        el.style.transform = 'translateY(100%)'
        setTimeout(onClose, 160)
      } else {
        el.style.transform = ''
        setTimeout(() => { el.style.transition = '' }, 200)
      }
    }

    const ts = (e: TouchEvent) => begin(e.touches[0]!.clientY, e.target, true)
    const tm = (e: TouchEvent) => {
      if (move(e.touches[0]!.clientY) && e.cancelable) e.preventDefault()
    }
    const md = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      if (!(e.target instanceof Element) || !e.target.closest('.grab, .sheet-top') || e.target.closest('button')) return
      begin(e.clientY, e.target, false)
      const mm = (ev: PointerEvent) => void move(ev.clientY)
      const mu = () => {
        window.removeEventListener('pointermove', mm)
        window.removeEventListener('pointerup', mu)
        end()
      }
      window.addEventListener('pointermove', mm)
      window.addEventListener('pointerup', mu)
    }

    el.addEventListener('touchstart', ts, { passive: true })
    el.addEventListener('touchmove', tm, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    el.addEventListener('pointerdown', md)
    return () => {
      el.removeEventListener('touchstart', ts)
      el.removeEventListener('touchmove', tm)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('pointerdown', md)
    }
  }, [ref, onClose])
}
