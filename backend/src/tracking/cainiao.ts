import type { Status } from 'shared'
import { z } from 'zod'
import { countryCode } from './countries.ts'
import type { CarrierEvent, TrackingProvider } from './types.ts'

// Unofficial endpoint behind Cainiao's public tracking page: it may change without notice.
const responseSchema = z.object({
  success: z.literal(true),
  module: z
    .array(
      z.object({
        status: z.string().nullish(),
        originCountry: z.string().nullish(),
        destCountry: z.string().nullish(),
        detailList: z.array(
          z.object({
            time: z.number(),
            standerdDesc: z.string().nullish(),
            desc: z.string().nullish(),
            actionCode: z.string().nullish(),
          }),
        ),
      }),
    )
    .min(1),
})

function statusOf(code: string, text: string): Status | null {
  if (code === 'GTMS_SIGNED') return 'delivered'
  if (/FAIL|EXCEPTION|RETURN/.test(code)) return 'exception'
  if (code === 'GTMS_DO_DEPART') return 'out_for_delivery'
  if (/^GTMS.*(?:STATION|PICK|STA_)/.test(code) || /ready for (?:pick|collect)|awaiting collection|à retirer|prêt pour le retrait/i.test(text)) return 'available_for_pickup'
  if (/^CC_.*START|^CC_.*HOLD/.test(code)) return 'customs'
  if (code === 'LAST_MILE_ASN_NOTIFY') return null
  if (/^PARCEL_ORDER/.test(code)) return 'announced'
  return 'in_transit'
}

export function parseCainiao(json: unknown): CarrierEvent[] {
  const parcel = responseSchema.parse(json).module[0]!
  const origin = countryCode(parcel.originCountry)
  const destination = countryCode(parcel.destCountry)
  const events = parcel.detailList.map((step): CarrierEvent => {
    const code = step.actionCode ?? ''
    const text = step.standerdDesc || step.desc || 'Mise à jour du transporteur'
    const [, place, rest] = /^\[([^\]]{2,60})\]\s*(.+)$/s.exec(text) ?? []
    // Sorting centres (SC_) are on the sender's side, local delivery (GTMS_) on mine.
    const country = code.startsWith('SC_') ? origin : code.startsWith('GTMS_') ? destination : undefined
    return {
      at: new Date(step.time).toISOString(),
      status: statusOf(code, text),
      description: (rest ?? text).slice(0, 300),
      ...(place && country && { place }),
      ...(country && { country }),
    }
  })
  const latest = events.toSorted((a, b) => b.at.localeCompare(a.at))[0]
  if (parcel.status === 'DELIVERED' && latest && !events.some((e) => e.status === 'delivered')) latest.status = 'delivered'
  return events
}

export const cainiao: TrackingProvider = {
  id: 'cainiao',
  supports: (number, carrier) => carrier === 'cainiao' || /^(?:DO[A-Z]{2}\d{13}[A-Z]{2}|LP\d{14,18}|CN[A-Z]{2}\d{9,}[A-Z]*)$/.test(number),
  async track({ number }) {
    const url = new URL('https://global.cainiao.com/global/detail.json')
    url.search = new URLSearchParams({ mailNos: number, lang: 'fr-FR' }).toString()
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`Cainiao répond HTTP ${response.status}`)
    try {
      return { events: parseCainiao(await response.json()) }
    } catch {
      throw new Error('Réponse de Cainiao illisible : son format a peut-être changé')
    }
  },
}
