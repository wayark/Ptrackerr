import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDatabase, type Database } from '../src/db/index.ts'
import type { ParcelUpdate } from '../src/extract/types.ts'
import { applyUpdate } from '../src/parcels.ts'
import { parseCainiao } from '../src/tracking/cainiao.ts'
import { countryCode } from '../src/tracking/countries.ts'
import { geocodePending } from '../src/tracking/geocode.ts'
import { refreshDue } from '../src/tracking/refresh.ts'
import { createShip24, locate, parseShip24 } from '../src/tracking/ship24.ts'
import { toUtc } from '../src/tracking/time.ts'
import { NotTrackable, type CarrierEvent, type TrackingProvider, type TrackingRequest } from '../src/tracking/types.ts'
import { getParcel } from '../src/views.ts'

const NOW = new Date('2026-12-20T12:00:00Z')
const update = (values: Partial<ParcelUpdate>): ParcelUpdate => ({ kind: 'parcel', direction: 'incoming', description: 'x', ...values })
const at = (day: number) => ({ occurredAt: new Date(Date.UTC(2026, 11, day)).toISOString(), source: 'email', trusted: true })
const event = (day: number, values: Partial<CarrierEvent> = {}): CarrierEvent => ({
  at: new Date(Date.UTC(2026, 11, day, 6)).toISOString(), status: 'in_transit', description: 'étape', ...values,
})
const number = (db: Database) => ({ ...db.prepare('SELECT * FROM tracking_numbers').get() })

function fakeProvider(answer: () => CarrierEvent[]): TrackingProvider & { calls: TrackingRequest[] } {
  const calls: TrackingRequest[] = []
  return {
    id: 'fake',
    calls,
    supports: () => true,
    async track(request) {
      calls.push(request)
      return { events: answer(), remoteId: 'remote-1' }
    },
  }
}

test('local times are read as Paris time, in winter and summer', () => {
  assert.equal(toUtc('2026-12-19T11:58:07'), '2026-12-19T10:58:07.000Z')
  assert.equal(toUtc('2026-07-01T12:00:00'), '2026-07-01T10:00:00.000Z')
  assert.equal(toUtc('2026-12-16T20:59:00+09:00'), '2026-12-16T11:59:00.000Z')
  assert.equal(toUtc('n/a'), undefined)
})

test('country names', () => {
  const cases = { FR: 'FR', GERMANY: 'DE', 'HONG KONG SAR, CHINA': 'HK', 'UNITED ARAB EMIRATES': 'AE', 'Mainland China': 'CN', 'Chine continentale': 'CN', Allemagne: 'DE', ZZ: undefined, Nowhere: undefined }
  for (const [name, code] of Object.entries(cases)) assert.equal(countryCode(name), code, name)
})

test('Ship24: finds the place of each carrier', () => {
  assert.deepEqual(locate({ location: 'OSAKA - JAPAN', status: 'Processed' }), { place: 'OSAKA', country: 'JP' })
  assert.deepEqual(locate({ location: 'HONG KONG - HONG KONG SAR, CHINA' }), { place: 'HONG KONG', country: 'HK' })
  assert.deepEqual(locate({ location: 'LYON, FR' }), { place: 'LYON', country: 'FR' })
  assert.deepEqual(locate({ location: 'FR' }), { country: 'FR' })
  const chronopost = (status: string) => locate({ courierCode: 'chronopost', status })
  assert.deepEqual(chronopost('HUB LONGJUMEAU - CHRONOPOST, Shipment in transit'), { place: 'LONGJUMEAU', country: 'FR' })
  assert.deepEqual(chronopost('POITIERS CHRONOPOST, Shipment in transit'), { place: 'POITIERS', country: 'FR' })
  assert.deepEqual(chronopost('BREST - FR - SHOP, Delivered'), { place: 'BREST', country: 'FR' })
  assert.deepEqual(chronopost('Shipment in preparation to be shipped'), {})
  const relay = (status: string) => locate({ courierCode: 'mondialrelay', status })
  assert.deepEqual(relay('Prise en charge de votre colis sur notre site logistique de REAU.'), { place: 'REAU', country: 'FR' })
  assert.deepEqual(relay('Colis expédié depuis le site TRAPPES'), { place: 'TRAPPES', country: 'FR' })
  assert.deepEqual(relay('Colis expédié depuis le site logistique'), {})
  // The parcel was still in Japan.
  assert.deepEqual(locate({ location: 'LYON - FRANCE', status: 'Customs clearance status updated. Note' }), {})
})

test('Ship24: maps statuses and drops undated steps', () => {
  const events = parseShip24([
    { occurrenceDatetime: '2026-12-19T11:00:00Z', statusMilestone: 'failed_attempt', status: 'Absent' },
    { occurrenceDatetime: '2026-12-18T11:00:00Z', statusMilestone: 'in_transit', statusCode: 'customs_pending' },
    { statusMilestone: 'delivered' },
  ])
  assert.deepEqual(events.map((e) => e.status), ['exception', 'customs'])
})

test('Ship24: registers only when needed, allowed and within the quota', async () => {
  const run = async (options: { exists?: boolean; remaining?: number; request?: Partial<TrackingRequest>; postcode?: string }) => {
    const calls: { path: string; body?: unknown }[] = []
    const tracking = { trackings: [{ tracker: { trackerId: 't1' }, events: [] }] }
    const fake = async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace('https://api.ship24.com/public/v1', '')
      calls.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
      if (path === '/quotas') {
        return Response.json({ data: { quotas: [{ plan: { type: 'per-shipment' }, quota: { limit: 10, used: 0, remaining: options.remaining ?? 5 } }] } })
      }
      if (path.endsWith('/results') && !options.exists) return Response.json({ data: null }, { status: 404 })
      return Response.json({ data: tracking })
    }
    const ship24 = createShip24('key', options.postcode, fake as typeof fetch)
    const result = await ship24
      .track({ number: 'N1', carrier: null, remoteId: null, mayRegister: true, ...options.request })
      .then((r) => r.remoteId, (e: Error) => e)
    return { result, calls, registered: calls.some((c) => c.path === '/trackers/track') }
  }

  assert.deepEqual((await run({ exists: true })).registered, false)
  assert.equal((await run({})).result, 't1')
  const relay = await run({ request: { carrier: 'mondialrelay' }, postcode: '75001' })
  assert.deepEqual(relay.calls.at(-1)?.body, {
    trackingNumber: 'N1', destinationCountryCode: 'FR', courierCode: ['mondialrelay'], destinationPostCode: '75001',
  })
  const dhl = await run({ request: { carrier: 'dhl' }, postcode: '75001' })
  assert.equal('destinationPostCode' in (dhl.calls.at(-1)?.body as object), false)
  for (const refused of [
    await run({ remaining: 0 }),
    await run({ request: { mayRegister: false } }),
    await run({ request: { carrier: 'mondialrelay' } }),
  ]) {
    assert.ok(refused.result instanceof NotTrackable)
    assert.equal(refused.registered, false)
  }
})

test('Ship24: the estimated day is kept until the parcel arrives', async () => {
  const day = async (estimatedDeliveryDate: string | null) => {
    const fake = async () =>
      Response.json({ data: { trackings: [{ tracker: { trackerId: 't1' }, shipment: { delivery: { estimatedDeliveryDate } }, events: [] }] } })
    const result = await createShip24('key', undefined, fake as typeof fetch).track({ number: 'N1', carrier: null, remoteId: 't1', mayRegister: false })
    return result.estimatedDelivery
  }
  assert.equal(await day('2026-12-18T23:52:02.000Z'), '2026-12-18')
  assert.equal(await day(null), undefined)

  const db = openDatabase(':memory:')
  const id = applyUpdate(db, update({ trackingNumber: 'N1', status: 'in_transit' }), at(18))
  const estimate = () => getParcel(db, id, () => true)!.estimatedDelivery
  const answer = (estimatedDelivery?: string): TrackingProvider => ({
    id: 'fake', supports: () => true, track: async () => ({ events: [event(19)], estimatedDelivery }),
  })
  assert.equal(estimate(), null)
  await refreshDue(db, [answer('2026-12-22')], NOW)
  assert.equal(estimate(), '2026-12-22')
  applyUpdate(db, update({ trackingNumber: 'N1', status: 'available_for_pickup' }), at(21))
  assert.equal(estimate(), null)
})

test('Cainiao', () => {
  const step = (time: number, actionCode: string, standerdDesc: string) => ({ time, actionCode, standerdDesc, desc: '' })
  const events = parseCainiao({
    success: true,
    module: [{
      status: 'DELIVERED', originCountry: 'Mainland China', destCountry: 'France',
      detailList: [
        step(4e12, 'GTMS_SIGNED', '[Testville] Colis livré'),
        step(3e12, 'CC_EX_START', 'Dédouanement'),
        step(2e12, 'SC_INBOUND_SUCCESS', '[Test Town] Au centre de tri'),
      ],
    }],
  })
  assert.deepEqual(events.map((e) => [e.status, e.place, e.country, e.description]), [
    ['delivered', 'Testville', 'FR', 'Colis livré'],
    ['customs', undefined, undefined, 'Dédouanement'],
    ['in_transit', 'Test Town', 'CN', 'Au centre de tri'],
  ])
  assert.throws(() => parseCainiao({ success: false }))
})

test('refresh: replaces the history, waits 6 hours, and stops once delivered', async () => {
  const db = openDatabase(':memory:')
  const id = applyUpdate(db, update({ trackingNumber: 'A', status: 'available_for_pickup', action: { type: 'pickup' } }), at(17))
  let events = [event(18), event(19)]
  const provider = fakeProvider(() => events)
  await refreshDue(db, [provider], NOW)
  await refreshDue(db, [provider], new Date(NOW.getTime() + 5 * 3_600_000))
  assert.equal(provider.calls.length, 1)

  events = [event(18, { description: 'corrigé' }), event(20, { status: 'delivered' })]
  await refreshDue(db, [provider], new Date(NOW.getTime() + 7 * 3_600_000))
  assert.equal(provider.calls[1]?.remoteId, 'remote-1')
  const parcel = getParcel(db, id, () => true, NOW.getTime())!
  assert.equal(parcel.status, 'delivered')
  assert.equal(parcel.actions.length, 0)
  assert.deepEqual(parcel.events.map((e) => e.description), ['étape', 'corrigé', 'x'])

  await refreshDue(db, [provider], new Date(NOW.getTime() + 30 * 86_400_000))
  assert.equal(provider.calls.length, 2)
})

test('refresh: an outage or an empty answer keeps what is known, with spaced retries', async () => {
  const db = openDatabase(':memory:')
  applyUpdate(db, update({ trackingNumber: 'A' }), at(17))
  let answer: () => CarrierEvent[] = () => [event(18)]
  const provider = fakeProvider(() => answer())
  const steps = () => db.prepare('SELECT COUNT(*) AS n FROM tracking_events').get()!.n
  await refreshDue(db, [provider], NOW)
  answer = () => []
  await refreshDue(db, [provider], new Date(NOW.getTime() + 7 * 3_600_000))
  assert.equal(steps(), 2)

  answer = () => { throw new Error('panne') }
  const first = new Date(NOW.getTime() + 14 * 3_600_000)
  assert.deepEqual(await refreshDue(db, [provider], first), ['panne'])
  assert.deepEqual([number(db).failures, number(db).next_check_at], [1, new Date(first.getTime() + 30 * 60_000).toISOString()])
  assert.equal(steps(), 2)

  answer = () => { throw new NotTrackable('quota') }
  assert.deepEqual(await refreshDue(db, [provider], new Date(first.getTime() + 3_600_000)), [])
  assert.equal(number(db).problem, 'quota')
})

test('refresh: an old parcel does not use up quota, an outgoing one is left alone', async () => {
  const db = openDatabase(':memory:')
  applyUpdate(db, update({ trackingNumber: 'OLD' }), at(1))
  applyUpdate(db, update({ trackingNumber: 'NEW' }), at(18))
  applyUpdate(db, update({ trackingNumber: 'SENT', direction: 'outgoing' }), at(18))
  const provider = fakeProvider(() => [])
  await refreshDue(db, [provider], NOW)
  assert.deepEqual(provider.calls.map((c) => [c.number, c.mayRegister]), [['NEW', true], ['OLD', false]])
})

test('route: towns first, a country only when nothing better is known', async () => {
  const db = openDatabase(':memory:')
  const id = applyUpdate(db, update({ trackingNumber: 'A' }), at(10))
  const other = applyUpdate(db, update({ trackingNumber: 'B' }), at(10))
  const provider = fakeProvider(() => [])
  provider.track = async ({ number: n }) => ({
    events: n === 'B' ? [event(11, { country: 'FR' })] : [
      event(11, { place: 'Osaka', country: 'JP' }), event(12, { place: 'OSAKA', country: 'JP' }),
      event(13, { country: 'FR' }), event(14, { place: 'Lyon', country: 'FR' }), event(15, { place: 'Nulle Part', country: 'FR' }),
    ],
  })
  await refreshDue(db, [provider], NOW)
  const asked: string[] = []
  const lookup = async (p: Record<string, string>): Promise<[number, number] | null> => {
    asked.push(p.city ?? p.q ?? `country:${p.country}`)
    return (p.city ?? p.q) === 'NULLE PART' ? null : p.city === 'OSAKA' ? [34, 135] : p.city === 'LYON' ? [45, 4] : [46, 2]
  }
  await geocodePending(db, lookup, 0)
  const before = asked.length
  await geocodePending(db, lookup, 0)
  assert.equal(asked.length, before, 'every place is asked once, even when not found')
  const route = (parcel: number) => getParcel(db, parcel, () => true)!.route.map((p) => [p.place, p.precision])
  assert.deepEqual(route(id), [['Osaka', 'city'], ['Lyon', 'city']])
  assert.deepEqual(route(other), [['FR', 'country']])
})
