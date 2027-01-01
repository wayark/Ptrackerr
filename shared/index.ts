// API contract between the backend and the app. Nothing else belongs here.
import { z } from 'zod'

export const STATUSES = [
  'announced', 'in_transit', 'customs', 'out_for_delivery', 'available_for_pickup', 'delivered', 'exception', 'unknown',
] as const
export type Status = (typeof STATUSES)[number]
export type ActionType = 'pickup' | 'customs' | 'address'

export interface Position {
  lat: number
  lng: number
  place: string
  /** "country" means the exact place is unknown. */
  precision: 'city' | 'country'
  at: string
}

export interface ParcelEvent {
  id: number
  at: string
  status: Status | null
  description: string
  place: string | null
  source: 'email' | 'manual' | 'carrier'
}

export interface RequiredAction {
  type: ActionType
  deadline: string | null
  place: string | null
  code: string | null
  amount: string | null
  /** The sender could not be verified: possible scam. */
  suspicious: boolean
}

export interface TrackingNumber {
  number: string
  carrier: string | null
  /** False when no source covers this number: its steps are added by hand. */
  automatic: boolean
  checkedAt: string | null
  problem: string | null
}

export interface Parcel {
  id: number
  origin: 'email' | 'manual'
  label: string | null
  merchant: string | null
  orderNumber: string | null
  status: Status
  updatedAt: string
  /** No news for a long time: probably received without any confirmation. */
  stale: boolean
  /** YYYY-MM-DD, only when the carrier announces it and the parcel is still on its way. */
  estimatedDelivery: string | null
  trackingNumbers: TrackingNumber[]
  actions: RequiredAction[]
  lastEvent: ParcelEvent | null
  /** Known places in chronological order; the last one is the current position. */
  route: Position[]
}

export interface ParcelDetail extends Parcel {
  events: ParcelEvent[]
}

export interface Health {
  syncing: boolean
  lastSyncAt: string | null
  problems: string[]
  unrecognizedMails: { sender: string; subject: string; at: string }[]
  ship24: { used: number; limit: number | null } | null
}

const text = z.string().trim().min(1).max(120)
const trackingNumber = z
  .string()
  .transform((v) => v.replace(/\s/g, '').toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]{5,50}$/))
const carrier = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/)

export const createParcelSchema = z
  .strictObject({ label: text.optional(), trackingNumber: trackingNumber.optional(), carrier: carrier.optional() })
  .refine((v) => v.label || v.trackingNumber, { message: 'Un libellé ou un numéro de suivi est nécessaire' })
export type CreateParcel = z.input<typeof createParcelSchema>

export const updateParcelSchema = z
  .strictObject({
    label: text.nullable(),
    archived: z.boolean(),
    trackingNumber,
    carrier: carrier.nullable(),
  })
  .partial()
export type UpdateParcel = z.input<typeof updateParcelSchema>

export const createEventSchema = z.strictObject({
  status: z.enum(STATUSES),
  description: text.optional(),
  place: text.optional(),
  at: z.iso.datetime({ offset: true }).optional(),
})
export type CreateEvent = z.input<typeof createEventSchema>
