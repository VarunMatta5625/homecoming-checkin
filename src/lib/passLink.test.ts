import { describe, expect, it } from 'vitest'
import { newPassCode, newQrToken } from './ids.ts'
import { parsePassLink, passLink, passMessage, whatsappLink } from './passLink.ts'

const pass = { token: newQrToken(), passCode: newPassCode('GH26'), name: 'K. Ravi & Sons #1.' }
const hashOf = (link: string) => new URL(link).hash

describe('pass link', () => {
  it('carries the pass after the # and reads it back', () => {
    const link = passLink('https://example.com', pass)
    expect(new URL(link).pathname).toBe('/pass')
    expect(new URL(link).search).toBe('')
    expect(parsePassLink(hashOf(link))).toEqual(pass)
    expect(link.endsWith(pass.passCode)).toBe(true)
  })
  it('rejects a cut or altered link', () => {
    const hash = hashOf(passLink('https://example.com', pass))
    for (const bad of ['', '#', hash.slice(0, -3), '#t=short&p=' + pass.passCode, '#t=' + pass.token + '&p=nope', '#p=' + pass.passCode]) expect(parsePassLink(bad), bad).toBeNull()
  })
  it('opens the guest’s chat with the whole message', () => {
    const text = passMessage('Ravi', 'Homecoming 2026', pass.passCode, passLink('https://example.com', pass))
    const url = new URL(whatsappLink('9876543210', text))
    expect(url.origin + url.pathname).toBe('https://wa.me/919876543210')
    expect(url.searchParams.get('text')).toBe(text)
    expect(text).toMatch(/^Hi Ravi, here is your GITAM Homecoming 2026 pass\. Pass code: GH26-.{5}\. Show this QR at entry: https:/)
  })
})
