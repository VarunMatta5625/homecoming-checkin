/**
 * Why did the server refuse a request?
 *  'removed': the sign-in is fine, but this person was switched off or is no longer on the list (migration 11 words
 *             this "Your account is switched off or removed"). Signing in again will not help. A role that is merely too
 *             low says "not authorised" and is not this.
 *  'expired': the sign-in itself is missing or out of date (an expired token, or no token at all). Before migration 11
 *             is applied a switched-off account also lands here, which only shows the "please sign in again" banner.
 *  null:      anything else (a bad request, a network problem): not about who the person is.
 */
export function authFailure(error: { message: string; code?: string; status?: number }): 'removed' | 'expired' | null {
  if (error.code === '42501' && /switched off or removed/i.test(error.message)) return 'removed'
  if (error.code === '42501' || error.code === 'PGRST301' || error.status === 401 || error.status === 403) return 'expired'
  return null
}

/**
 * How did a campus answer "am I on your list?" when the call itself failed?
 *  'down':    no answer (offline, paused project, 5xx). Try again later.
 *  'refused': the campus answered but cannot take this sign-in (it does not trust the hub token, the token is out of date, or
 *             whoami is not installed yet). That is a set-up problem, not "you are not on the list", so nobody gets signed out.
 *  'no':      any other error; the person is treated as not listed there.
 */
export function whoamiOutcome(error: { message: string; code?: string; status?: number }): 'down' | 'refused' | 'no' {
  const status = error.status ?? 0
  if (error.code?.startsWith('PGRST30') || error.code === 'PGRST202' || error.code === '42883' || status === 401 || status === 403) return 'refused'
  if (!error.code || status >= 500 || /fetch|network|timeout/i.test(error.message)) return 'down'
  return 'no'
}
