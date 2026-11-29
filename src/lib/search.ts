/** Lower case, accents removed, every kind of space squashed to one. "Zoë  Müller" and "zoe muller" become the same text. */
export const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Does this guest match what the volunteer typed? Every word typed must be in the name (any order, any case, accents ignored),
 * or what was typed is a pass code (4 characters or more, with or without the dash). Punctuation is plain text, never a pattern.
 */
export function matchesQuery(p: { nameLc: string; passCode: string }, query: string): boolean {
  const q = plain(query)
  if (!q) return true
  const name = plain(p.nameLc)
  if (q.split(' ').every((w) => name.includes(w))) return true
  const code = q.replace(/[^a-z0-9]/g, '')
  return code.length >= 4 && p.passCode.toLowerCase().replace(/[^a-z0-9]/g, '').includes(code)
}
