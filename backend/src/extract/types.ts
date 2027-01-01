export type Status =
  | 'announced'
  | 'in_transit'
  | 'customs'
  | 'out_for_delivery'
  | 'available_for_pickup'
  | 'delivered'
  | 'exception'
  | 'unknown'

export type Carrier = 'cainiao' | 'chronopost' | 'colissimo' | 'dhl' | 'mondialrelay' | 'amazon'

export type ActionType = 'pickup' | 'customs' | 'address'

export interface ExtractedAction {
  type: ActionType
  /** YYYY-MM-DD */
  deadline?: string
  place?: string
  code?: string
  amount?: string
}

export interface ParcelUpdate {
  kind: 'parcel'
  /** Outgoing parcels are recorded so that later mails about them are not mistaken for mine. */
  direction: 'incoming' | 'outgoing'
  carrier?: Carrier
  trackingNumber?: string
  merchant?: string
  orderNumber?: string
  label?: string
  /** Undefined when the mail says nothing about where the parcel is. */
  status?: Status
  description: string
  action?: ExtractedAction
  resolves?: ActionType
}

export type Extraction = ParcelUpdate | { kind: 'ignored'; reason: string } | { kind: 'unrecognized' }
