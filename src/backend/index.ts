import { LIVE } from '../lib/config.ts'
import { supabaseBackend } from './supabase.ts'
import type { Backend } from './types.ts'

/**
 * Live mode talks to Supabase. Demo mode runs on built-in fake data, loaded only when it is needed: a production build
 * with real keys sets __DEMO_BUNDLED__ to false (vite.config.ts), so the fake roster never reaches the live app.
 */
async function pick(): Promise<Backend> {
  if (LIVE) return supabaseBackend
  if (__DEMO_BUNDLED__) return (await import('./demoBackend.ts')).demoBackend
  throw new Error('This build has no demo mode.')
}

export const backend: Backend = await pick()
