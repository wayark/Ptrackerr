import type { Parcel, Position } from 'shared'
import { expect, test } from 'vitest'
import { distance, frame, groupMarkers, overviewMarkers, routeMarkers, toArcs } from '../src/geo.ts'
import { ago, arrivalText, deadlineText, groupParcels, placeName, title, trackingUrl } from '../src/model.ts'

const parcel = (values: Partial<Parcel>): Parcel => ({
  id: 1, origin: 'email', label: null, merchant: null, orderNumber: null, status: 'in_transit', updatedAt: '2026-12-01T00:00:00Z',
  stale: false, estimatedDelivery: null, trackingNumbers: [], actions: [], lastEvent: null, route: [], ...values,
})
const at = (place: string, lat: number, lng: number): Position => ({ lat, lng, place, precision: 'city', at: '2026-12-01T00:00:00Z' })
const pickup = (deadline: string) => [{ type: 'pickup' as const, deadline, place: null, code: null, amount: null, suspicious: false }]
const OSAKA = at('OSAKA', 34.7, 135.5)
const LYON = at('LYON', 45.8, 4.8)
const TRAPPES = at('TRAPPES', 48.8, 2)
const LEIPZIG = at('LEIPZIG', 51.3, 12.4)
const REAU = at('REAU', 48.6, 2.6)

test('sorts what I have to do first, then what arrives soon', () => {
  const groups = groupParcels([
    parcel({ id: 1 }),
    parcel({ id: 2, status: 'out_for_delivery' }),
    parcel({ id: 3, status: 'available_for_pickup', actions: pickup('2026-12-09') }),
    parcel({ id: 4, status: 'customs', actions: pickup('2026-12-05') }),
    parcel({ id: 5, status: 'delivered' }),
    parcel({ id: 6, status: 'available_for_pickup', stale: true, actions: pickup('2026-10-01') }),
    parcel({ id: 7, updatedAt: '2026-12-02T00:00:00Z' }),
  ])
  const ids = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((p) => p.id)]))
  expect(ids).toEqual({ todo: [4, 3], active: [2, 7, 1], stale: [6], delivered: [5] })
})

test('deadlines and dates in plain words', () => {
  const now = new Date(2026, 11, 24, 23, 30)
  expect(deadlineText('2026-12-23', now)).toMatch(/^délai dépassé/)
  expect(deadlineText('2026-12-24', now)).toBe("dernier jour aujourd'hui")
  expect(deadlineText('2026-12-25', now)).toMatch(/^jusqu'à demain/)
  expect(deadlineText('2027-01-02', now)).toMatch(/9 jours/)
  expect(['2026-12-25', '2026-12-28', '2026-12-20'].map((d) => arrivalText(d, now))).toEqual([
    'vendredi 25 décembre (demain)', 'lundi 28 décembre (dans 4 jours)', 'dimanche 20 décembre (date dépassée)',
  ])
  expect(ago(new Date(2026, 11, 24, 23, 0).toISOString(), now)).toBe('il y a 30 min')
  expect(ago(new Date(2026, 11, 21, 12, 0).toISOString(), now)).toBe('il y a 3 jours')
})

test('names and links', () => {
  expect(['VAULX-EN-VELIN', 'FR', 'Shatian Town'].map(placeName)).toEqual(['Vaulx-En-Velin', 'France', 'Shatian Town'])
  expect(title(parcel({ trackingNumbers: [{ number: '1', carrier: 'dhl', automatic: true, checkedAt: null, problem: null }] }))).toBe('Colis DHL')
  expect(trackingUrl({ number: 'A&B', carrier: 'dhl' })).toMatch(/^https:\/\/www\.dhl\.com\/.*A%26B$/)
  expect(trackingUrl({ number: '1', carrier: null })).toBeNull()
})

test('a parcel without a position is not on the globe', () => {
  expect(overviewMarkers([parcel({})])).toEqual([])
  expect(routeMarkers(parcel({}))).toEqual([])
  expect(toArcs([])).toEqual([])
  expect(frame([])).toBeNull()
})

test('overview: neighbours share a marker', () => {
  const markers = overviewMarkers([
    parcel({ id: 1, route: [TRAPPES] }), parcel({ id: 2, route: [REAU] }), parcel({ id: 3, route: [LYON, OSAKA], label: 'Thé' }),
  ])
  expect(markers.map((m) => [m.parcels.length, m.text])).toEqual([[2, '2'], [1, 'Thé']])
})

test('category: stops are dots, and only where no parcel is', () => {
  const markers = groupMarkers([parcel({ id: 1, route: [OSAKA, LYON] }), parcel({ id: 2, route: [OSAKA, LYON, TRAPPES] }), parcel({ id: 3 })])
  expect(markers.map((m) => [m.kind, m.parcels[0]!.id])).toEqual([['parcel', 1], ['parcel', 2], ['step', 1]])
})

test('route: one marker per place, without overlapping names', () => {
  const route = [OSAKA, LYON, LEIPZIG, LYON]
  expect(toArcs(route).map((a) => a.last)).toEqual([false, false, true])
  expect(routeMarkers(parcel({ route })).map((m) => [m.kind, m.text])).toEqual([['current', 'Lyon'], ['step', 'Osaka'], ['step', null]])
  expect(routeMarkers(parcel({ route: [TRAPPES, REAU, LYON] })).map((m) => m.text)).toEqual(['Lyon', 'Trappes'])
})

test('the camera shows the whole route', () => {
  const view = frame([OSAKA, LYON])!
  expect(distance(view, OSAKA)).toBeCloseTo(distance(view, LYON), 0)
  expect(view.altitude).toBeGreaterThan(frame([TRAPPES, LYON])!.altitude)
})
