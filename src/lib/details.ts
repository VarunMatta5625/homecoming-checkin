/** What a volunteer can note about a guest at Event check-in. Every field is optional. */
export interface GuestDetails {
  location: string
  organisation: string
  designation: string
  note: string
}

export const NO_DETAILS: GuestDetails = { location: '', organisation: '', designation: '', note: '' }

/** Longest each field may be. The server holds the same limits. */
export const DETAIL_MAX = { location: 100, organisation: 150, designation: 100, note: 500 } as const

export const hasDetails = (d: GuestDetails) => Object.values(d).some((v) => v.trim() !== '')

/** What an admin reads back: the fields, and who saved them last and when. */
export interface SavedDetails extends GuestDetails {
  by: string | null
  at: number
}
