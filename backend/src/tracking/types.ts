import type { Status } from 'shared'

export interface CarrierEvent {
  /** ISO 8601, UTC */
  at: string
  status: Status | null
  description: string
  /** Town or hub; absent when unknown or when the step does not move the parcel. */
  place?: string
  /** ISO 3166-1 alpha-2 */
  country?: string
}

export interface TrackingResult {
  events: CarrierEvent[]
  /** Identifier to reuse on the next call. */
  remoteId?: string
  /** YYYY-MM-DD */
  estimatedDelivery?: string
}

export interface TrackingRequest {
  number: string
  carrier: string | null
  remoteId: string | null
  /** Whether a new registration, which uses up quota, is acceptable. */
  mayRegister: boolean
}

export interface TrackingProvider {
  id: string
  supports(number: string, carrier: string | null): boolean
  track(request: TrackingRequest): Promise<TrackingResult>
}

/** Not an outage: retrying soon is pointless. The message is shown to the user. */
export class NotTrackable extends Error {}
