import { EVENT_NAME, MAX_BATCH_YEAR, MIN_BATCH_YEAR, PASS_PREFIX, SCHOOLS } from './config.ts'
import { createStore } from './store.ts'

/** What differs between campuses. The server's event_settings row is the truth (get_settings); this is its copy on the phone. */
export interface Campus {
  code: 'VSKP' | 'BLR' | 'HYD'
  name: string
  eventName: string
  eventDate: string | null
  venue: string | null
  /** BLR: Security comes before Event check-in. Elsewhere Event check-in is the first stage. */
  securityStep: boolean
  /** BLR: Verification comes before Security. Only ever on together with securityStep. */
  verificationStep: boolean
  minBatchYear: number
  maxBatchYear: number
  schools: string[]
  /** What this campus's pass codes and QR text start with (GH26). */
  passPrefix: string
}

/** Used until the first sync, and in demo mode. Same values the app had before campuses existed. */
export const DEFAULT_CAMPUS: Campus = {
  code: 'VSKP',
  name: 'Visakhapatnam',
  eventName: EVENT_NAME,
  eventDate: null,
  venue: null,
  securityStep: false,
  verificationStep: false,
  minBatchYear: MIN_BATCH_YEAR,
  maxBatchYear: MAX_BATCH_YEAR,
  schools: SCHOOLS,
  passPrefix: PASS_PREFIX,
}

export const campusStore = createStore<{ campus: Campus }>({ campus: DEFAULT_CAMPUS }, 'gh26.campus')

export const getCampus = () => campusStore.get().campus
export const useCampus = () => campusStore.use().campus

/** Keep what the server sent; anything missing or malformed falls back to the default, so a bad row cannot blank the app. */
export function setCampus(raw: Partial<Campus> | null | undefined) {
  if (!raw) return
  const d = DEFAULT_CAMPUS
  const schools = Array.isArray(raw.schools) && raw.schools.every((s) => typeof s === 'string') && raw.schools.length ? raw.schools : d.schools
  const min = Number(raw.minBatchYear), max = Number(raw.maxBatchYear)
  campusStore.set({
    campus: {
      code: raw.code === 'BLR' || raw.code === 'HYD' || raw.code === 'VSKP' ? raw.code : d.code,
      name: raw.name || d.name,
      eventName: raw.eventName || d.eventName,
      eventDate: raw.eventDate ?? null,
      venue: raw.venue ?? null,
      securityStep: raw.securityStep === true,
      verificationStep: raw.verificationStep === true,
      minBatchYear: Number.isInteger(min) && min > 1900 ? min : d.minBatchYear,
      maxBatchYear: Number.isInteger(max) && max >= min ? max : d.maxBatchYear,
      schools,
      passPrefix: typeof raw.passPrefix === 'string' && /^[A-Z0-9]{2,6}$/.test(raw.passPrefix) ? raw.passPrefix : d.passPrefix,
    },
  })
}
