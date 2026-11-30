const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))

/** RFC 4122 v4. crypto.randomUUID only exists on secure origins, so build one from random bytes when it is missing. */
export const newId = () => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = bytes(16)
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
}

/** 128-bit random token, base64url, no PII. */
export function newQrToken() {
  return btoa(String.fromCharCode(...bytes(16))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** PREFIX-XXXXX (GH26-7K4Q), five characters that are easy to read aloud. */
export function newPassCode(prefix: string) {
  return prefix + '-' + [...bytes(5)].map((b) => ALPHABET[b % ALPHABET.length]).join('')
}

export const qrPayload = (token: string, prefix: string) => prefix + ':' + token

/** Pulls the token out of a scanned string, or null when it is not a Homecoming pass. */
export function parseQr(text: string, prefix: string): string | null {
  const t = text.trim(), start = prefix + ':'
  return t.startsWith(start) && t.length > start.length ? t.slice(start.length) : null
}

/** "gh26 7k4q" -> "GH26-7K4Q". Null when too short to be a code. */
export function normalizeCode(input: string, prefix: string): string | null {
  let s = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (s.startsWith(prefix)) s = s.slice(prefix.length)
  return s.length >= 4 ? prefix + '-' + s : null
}
