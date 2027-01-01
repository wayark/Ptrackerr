// Made-up parcels, to work on the interface without the backend: pnpm run demo
import type { CreateEvent, CreateParcel, Health, ParcelDetail, ParcelEvent, Position, Status, UpdateParcel } from 'shared'

const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()
const inDays = (days: number) => at(-days).slice(0, 10)
const PLACES: Record<string, [number, number]> = {
  Osaka: [34.69, 135.5], 'Hong Kong': [22.31, 113.92], Dubai: [24.9, 55.16], Leipzig: [51.34, 12.37], Lyon: [45.76, 4.83],
  Dongguan: [22.95, 113.63], Liege: [50.63, 5.57], Mions: [45.66, 4.96], Trappes: [48.78, 2.0], Reau: [48.61, 2.62], FR: [46.6, 1.89],
  Madrid: [40.42, -3.7],
}

let nextId = 1
let eventId = 1
type Step = [daysAgo: number, status: Status, description: string, place?: string]

function parcel(values: Partial<ParcelDetail>, steps: Step[]): ParcelDetail {
  const events: ParcelEvent[] = steps.map(([days, status, description, place]) => ({
    id: eventId++, at: at(days), status, description, place: place ?? null, source: 'carrier',
  }))
  const route = steps.flatMap(([days, , , place]): Position[] =>
    place ? [{ lat: PLACES[place]![0], lng: PLACES[place]![1], place, precision: place === 'FR' ? 'country' : 'city', at: at(days) }] : [],
  )
  const last = events.at(-1) ?? null
  return {
    id: nextId++, origin: 'email', label: null, merchant: null, orderNumber: null, status: last?.status ?? 'unknown',
    updatedAt: last?.at ?? at(0), stale: false, estimatedDelivery: null, trackingNumbers: [], actions: [], ...values,
    lastEvent: last, route, events: events.toReversed(),
  }
}
const number = (n: string, carrier: string | null, automatic = true) => [{ number: n, carrier, automatic, checkedAt: at(0.1), problem: null }]

let parcels: ParcelDetail[] = [
  parcel({ merchant: 'Maison du thé', estimatedDelivery: inDays(1), trackingNumbers: number('0000000001', 'dhl') }, [
    [6, 'in_transit', 'Colis pris en charge', 'Osaka'], [5, 'in_transit', 'Arrivé au centre de tri', 'Hong Kong'],
    [4, 'in_transit', 'En transit', 'Dubai'], [3, 'in_transit', 'Arrivé au centre de tri', 'Leipzig'], [0.2, 'out_for_delivery', 'En cours de livraison', 'Lyon'],
  ]),
  parcel({ merchant: 'AliExpress', label: 'Clavier mécanique', orderNumber: '1000000000000001', trackingNumbers: number('DOFR0000000000001HD', 'cainiao') }, [
    [4, 'announced', 'Commande préparée'], [3, 'in_transit', 'Départ du centre de tri', 'Dongguan'], [0.5, 'in_transit', 'Arrivé au centre de tri', 'Liege'],
  ]),
  parcel({
    merchant: 'Leboncoin', trackingNumbers: number('00000001', 'mondialrelay'),
    actions: [{ type: 'pickup', deadline: inDays(1), place: 'LOCKER GARE, 1 rue de la Gare', code: '123456', amount: null, suspicious: false }],
  }, [[4, 'in_transit', 'Pris en charge', 'Trappes'], [3, 'in_transit', 'En cours de traitement', 'Reau'], [0.3, 'available_for_pickup', 'Disponible au point de retrait', 'Lyon']]),
  parcel({
    merchant: 'Boutique inconnue', trackingNumbers: number('0000000002', 'dhl'),
    actions: [{ type: 'customs', deadline: null, place: null, code: null, amount: 'EUR 49.99', suspicious: true }],
  }, [[1, 'customs', 'Droits de douane à payer']]),
  parcel({ merchant: 'Cdiscount', label: 'Lampe de bureau', trackingNumbers: number('6A00000000001', 'colissimo') }, [[1, 'in_transit', 'Votre colis est en transit', 'FR']]),
  parcel({ merchant: 'Amazon', label: 'Câble USB-C', orderNumber: '000-0000000-0000001' }, [[2, 'announced', 'Commandé'], [1, 'in_transit', 'Expédié']]),
  parcel({ origin: 'manual', label: 'Colis de Camille', trackingNumbers: number('XYZ123456', null, false) }, [[2, 'in_transit', 'En transit', 'Madrid']]),
  parcel({ merchant: 'Chronopost', stale: true, trackingNumbers: number('AB000000001FR', 'chronopost') }, [[28, 'in_transit', 'En chemin']]),
  parcel({ merchant: 'AliExpress', label: 'Figurine', trackingNumbers: number('DOFR0000000000002HD', 'cainiao') }, [
    [12, 'in_transit', 'Départ du centre de tri', 'Dongguan'], [6, 'in_transit', 'Reçu par le livreur', 'Mions'], [5, 'delivered', 'Colis livré', 'Lyon'],
  ]),
]

const health: Health = {
  syncing: false, lastSyncAt: at(0.03), problems: [], ship24: { used: 4, limit: 10 },
  unrecognizedMails: [{ sender: 'contact@example.com', subject: 'Votre commande avance', at: at(2) }],
}

export function demo(method: string, path: string, body?: object): unknown {
  const id = Number(/^\/parcels\/(\d+)/.exec(path)?.[1])
  const found = parcels.find((p) => p.id === id)
  if (path === '/health') return structuredClone(health)
  if (path === '/sync') return { syncing: true }
  if (path === '/parcels' && method === 'GET') return structuredClone(parcels)
  if (path === '/parcels') {
    const input = body as CreateParcel
    const created = parcel({
      origin: 'manual', label: input.label ?? null,
      trackingNumbers: input.trackingNumber ? number(input.trackingNumber, input.carrier ?? null) : [],
    }, [])
    parcels = [created, ...parcels]
    return structuredClone(created)
  }
  if (!found) throw new Error('Colis introuvable')
  if (method === 'DELETE') parcels = parcels.filter((p) => p !== found)
  if (method === 'PATCH') {
    const input = body as UpdateParcel
    if (input.label !== undefined) found.label = input.label
    if (input.archived) parcels = parcels.filter((p) => p !== found)
  }
  if (method === 'POST') {
    const input = body as CreateEvent
    found.status = input.status
    found.updatedAt = at(0)
    found.lastEvent = { id: eventId++, at: at(0), status: input.status, description: input.description ?? 'Étape ajoutée', place: input.place ?? null, source: 'manual' }
    found.events.unshift(found.lastEvent)
  }
  return structuredClone(found)
}
