/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Set by vite.config.ts: package version plus the short commit. */
declare const __APP_VERSION__: string
/** Set by vite.config.ts: false in a production build that talks to real projects, so the fake demo roster is not shipped. */
declare const __DEMO_BUNDLED__: boolean
/** Set by vite.config.ts: when this build was made (ISO). The privacy page shows it as its last-updated date. */
declare const __BUILD_DATE__: string

interface ImportMetaEnv {
  readonly VITE_DEMO?: string
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_HUB_URL?: string
  readonly VITE_HUB_KEY?: string
  readonly VITE_CAMPUSES?: string
}
