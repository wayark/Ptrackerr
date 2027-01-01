import type { Status } from 'shared'
import { z } from 'zod'
import { countryCode } from './countries.ts'
import { toUtc } from './time.ts'
import { NotTrackable, type CarrierEvent, type TrackingProvider } from './types.ts'

const eventSchema = z.object({
  status: z.string().nullish(),
  occurrenceDatetime: z.string().nullish(),
  location: z.string().nullish(),
  courierCode: z.string().nullish(),
  statusCode: z.string().nullish(),
  statusMilestone: z.string().nullish(),
})
type Ship24Event = z.infer<typeof eventSchema>

const trackingsSchema = z.object({
  trackings: z.array(
    z.object({
      tracker: z.object({ trackerId: z.string() }),
      shipment: z.object({ delivery: z.object({ estimatedDeliveryDate: z.string().nullish() }).nullish() }).nullish(),
      events: z.array(eventSchema).nullish(),
    }),
  ),
})
const quotasSchema = z.object({
  quotas: z.array(
    z.object({
      plan: z.object({ type: z.string() }),
      quota: z.object({ limit: z.number().nullable(), used: z.number(), remaining: z.number().nullable() }),
    }),
  ),
})

const MILESTONES: Record<string, Status> = {
  info_received: 'announced',
  in_transit: 'in_transit',
  out_for_delivery: 'out_for_delivery',
  failed_attempt: 'exception',
  available_for_pickup: 'available_for_pickup',
  delivered: 'delivered',
  exception: 'exception',
}

/** Each carrier hides the place somewhere else. */
export function locate(event: Ship24Event): { place?: string; country?: string } {
  const text = event.status ?? ''
  // Paperwork can be done in the destination country long before the parcel gets there.
  if (/customs clearance status|payment/i.test(text)) return {}
  const location = event.location?.trim()
  if (location) {
    const alone = countryCode(location)
    if (alone) return { country: alone }
    const [, place, rest] = /^(.+?)(?: - |, )(.+)$/.exec(location) ?? []
    const country = countryCode(rest)
    return place && country ? { place, country } : {}
  }
  if (event.courierCode === 'chronopost') {
    const [, head] = /^([^,]+), /.exec(text) ?? []
    const [town, second] = (head ?? '').split(' - ')
    const place = town?.replace(/^HUB |\s*CHRONOPOST.*$/g, '').trim()
    return place ? { place, country: countryCode(second) ?? 'FR' } : {}
  }
  if (event.courierCode === 'mondialrelay') {
    const place = /\bsite (?:logistique de )?([A-ZÀ-Ý][A-ZÀ-Ý' -]{2,40}?)\.?$/.exec(text)?.[1]
    return place ? { place, country: 'FR' } : {}
  }
  return {}
}

export function parseShip24(events: Ship24Event[]): CarrierEvent[] {
  return events.flatMap((event): CarrierEvent[] => {
    const at = toUtc(event.occurrenceDatetime ?? '')
    if (!at) return []
    const customs = event.statusCode?.startsWith('customs') && event.statusMilestone === 'in_transit'
    return [
      {
        at,
        status: customs ? 'customs' : (MILESTONES[event.statusMilestone ?? ''] ?? null),
        description: (event.status || 'Mise à jour du transporteur').slice(0, 300),
        ...locate(event),
      },
    ]
  })
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(status === 401 ? 'Ship24 refuse la clé API' : `Ship24 répond HTTP ${status}`)
    this.status = status
  }
}

export interface Ship24 extends TrackingProvider {
  quota(): Promise<{ used: number; limit: number | null; remaining: number | null }>
}

export function createShip24(apiKey: string, postcode: string | undefined, request: typeof fetch = fetch): Ship24 {
  async function call<T>(schema: z.ZodType<T>, path: string, body?: object): Promise<T> {
    const response = await request(`https://api.ship24.com/public/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json; charset=utf-8' },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(90_000), // A first call may take a minute.
    })
    if (!response.ok) throw new HttpError(response.status)
    const parsed = z.object({ data: schema }).safeParse(await response.json())
    if (!parsed.success) throw new Error('Réponse de Ship24 illisible')
    return parsed.data.data
  }

  async function quota() {
    const { quotas } = await call(quotasSchema, '/quotas')
    const plan = quotas.find((q) => q.plan.type === 'per-shipment')
    if (!plan) throw new Error('Aucun quota par colis sur ce compte Ship24')
    return plan.quota
  }

  /** Looks for an existing tracker first: creating one is what uses up quota. */
  async function find(number: string, remoteId: string | null) {
    const path = remoteId ? `/trackers/${remoteId}/results` : `/trackers/search/${encodeURIComponent(number)}/results`
    try {
      return (await call(trackingsSchema, path)).trackings
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return []
      throw error
    }
  }

  return {
    id: 'ship24',
    quota,
    supports: (_number, carrier) => carrier !== 'amazon' && carrier !== 'cainiao',
    async track({ number, carrier, remoteId, mayRegister }) {
      let trackings = await find(number, remoteId)
      if (trackings.length === 0) {
        if (!mayRegister) throw new NotTrackable('Trop ancien pour utiliser le quota Ship24')
        if (carrier === 'mondialrelay' && !postcode) throw new NotTrackable('Code postal manquant (DEST_POSTCODE)')
        const { remaining } = await quota()
        if (remaining !== null && remaining <= 0) throw new NotTrackable('Quota Ship24 du mois épuisé')
        const known = carrier === 'chronopost' || carrier === 'dhl' || carrier === 'mondialrelay'
        ;({ trackings } = await call(trackingsSchema, '/trackers/track', {
          trackingNumber: number,
          destinationCountryCode: 'FR',
          ...(known && { courierCode: [carrier] }),
          ...(carrier === 'mondialrelay' && { destinationPostCode: postcode }),
        }))
      }
      const best = trackings.toSorted((a, b) => (b.events?.length ?? 0) - (a.events?.length ?? 0))[0]
      return {
        events: parseShip24(best?.events ?? []),
        remoteId: best?.tracker.trackerId,
        // Local time wrongly marked as UTC: only the day is reliable.
        estimatedDelivery: /^\d{4}-\d{2}-\d{2}/.exec(best?.shipment?.delivery?.estimatedDeliveryDate ?? '')?.[0],
      }
    },
  }
}
