/**
 * The pass a guest gets by WhatsApp. Everything the page needs is in the address after "#", so nothing is stored on a
 * server: the link works offline-registered, never expires while the app stays at this address, and the QR token is not
 * sent to any server or log.
 */

export interface LinkedPass {
  token: string
  passCode: string
  name: string
}

/** The pass code goes last: chat apps may leave trailing punctuation out of a link, and a name can end in a dot. */
export const passLink = (origin: string, p: LinkedPass) => origin + '/pass#' + new URLSearchParams({ t: p.token, n: p.name, p: p.passCode }).toString()

/** Null when the link was cut short or altered, so a broken QR is never shown. */
export function parsePassLink(hash: string): LinkedPass | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  const token = q.get('t') ?? '', passCode = q.get('p') ?? '', name = (q.get('n') ?? '').trim().slice(0, 200)
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token) || !/^[A-Z0-9]{2,6}-[A-Z0-9]{5}$/.test(passCode)) return null
  return { token, passCode, name }
}

/** Opens the chat with this Indian mobile (10 digits), the message typed and not yet sent. */
export const whatsappLink = (mobile10: string, text: string) => 'https://wa.me/91' + mobile10 + '?text=' + encodeURIComponent(text)

export const passMessage = (firstName: string, eventName: string, passCode: string, link: string) =>
  'Hi ' + firstName + ', here is your GITAM ' + eventName + ' pass. Pass code: ' + passCode + '. Show this QR at entry: ' + link
