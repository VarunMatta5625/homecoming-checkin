import type { IconName } from '../components/sprite.ts'

/** The admin pages: one list for the routes in App.tsx and the menu in the Account sheet. */
export const ADMIN_PAGES = [
  { path: '/admin/users', label: 'Users and roles', icon: 'users' },
  { path: '/admin/import', label: 'Import guests', icon: 'download' },
  { path: '/admin/audit', label: 'Audit log', icon: 'history' },
  { path: '/admin/devices', label: 'Devices', icon: 'phone' },
  { path: '/admin/counters', label: 'Counters', icon: 'settings' },
] as const satisfies readonly { path: string; label: string; icon: IconName }[]

export type AdminPath = (typeof ADMIN_PAGES)[number]['path'] | '/admin/flush'

/** Shown apart from the others, in the Danger zone. */
export const FLUSH_PATH = '/admin/flush' satisfies AdminPath
