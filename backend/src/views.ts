import type { Parcel, ParcelDetail, ParcelEvent, Position, RequiredAction, Status, TrackingNumber } from 'shared'
import type { Database } from './db/index.ts'

const DAY = 86_400_000
const STALE_AFTER = 21 * DAY
const KEEP_DELIVERED = 30 * DAY

type Supports = (number: string, carrier: string | null) => boolean

function toEvent(row: Record<string, unknown>): ParcelEvent {
  const source = row.source as string
  return {
    id: row.id as number,
    at: row.occurred_at as string,
    status: row.status as Status | null,
    description: row.description as string,
    place: row.location as string | null,
    source: source === 'email' || source === 'manual' ? source : 'carrier',
  }
}

function route(db: Database, parcelId: number): Position[] {
  const rows = db
    .prepare(
      `SELECT e.occurred_at AS at, e.location, e.country, c.lat, c.lng, k.lat AS country_lat, k.lng AS country_lng
       FROM tracking_events e
       LEFT JOIN places c ON c.name = UPPER(TRIM(e.location)) AND c.country = e.country
       LEFT JOIN places k ON k.name = '' AND k.country = e.country
       WHERE e.parcel_id = ? AND e.country IS NOT NULL ORDER BY e.occurred_at, e.id`,
    )
    .all(parcelId)
  const located = new Set(rows.filter((r) => r.lat !== null).map((r) => r.country))
  const positions: Position[] = []
  for (const r of rows) {
    const city = r.lat !== null
    // The middle of a country adds nothing once a town is known there.
    if (!city && (located.has(r.country) || r.country_lat === null)) continue
    const position: Position = {
      lat: (city ? r.lat : r.country_lat) as number,
      lng: (city ? r.lng : r.country_lng) as number,
      place: (city ? r.location : r.country) as string,
      precision: city ? 'city' : 'country',
      at: r.at as string,
    }
    const last = positions.at(-1)
    if (last && last.lat === position.lat && last.lng === position.lng) last.at = position.at
    else positions.push(position)
  }
  return positions
}

export function getParcel(db: Database, id: number, supports: Supports, now = Date.now()): ParcelDetail | null {
  const p = db.prepare("SELECT * FROM parcels WHERE id = ? AND direction = 'incoming'").get(id)
  if (!p) return null
  const events = db.prepare('SELECT * FROM tracking_events WHERE parcel_id = ? ORDER BY occurred_at DESC, id DESC').all(id).map(toEvent)
  const numbers = db.prepare('SELECT * FROM tracking_numbers WHERE parcel_id = ?').all(id)
  const actions = db.prepare('SELECT * FROM required_actions WHERE parcel_id = ? AND done_at IS NULL').all(id)
  return {
    id,
    origin: p.origin as 'email' | 'manual',
    label: p.label as string | null,
    merchant: p.merchant as string | null,
    orderNumber: p.order_number as string | null,
    status: p.status as Status,
    updatedAt: p.updated_at as string,
    stale: p.status !== 'delivered' && now - Date.parse(p.updated_at as string) > STALE_AFTER,
    estimatedDelivery:
      p.status === 'delivered' || p.status === 'available_for_pickup'
        ? null
        : (numbers.map((n) => n.estimated_delivery as string | null).filter((d) => d !== null).sort().at(-1) ?? null),
    trackingNumbers: numbers.map(
      (n): TrackingNumber => ({
        number: n.number as string,
        carrier: n.carrier as string | null,
        automatic: supports(n.number as string, n.carrier as string | null),
        checkedAt: n.checked_at as string | null,
        problem: n.problem as string | null,
      }),
    ),
    actions: actions.map(
      (a): RequiredAction => ({
        type: a.type as RequiredAction['type'],
        deadline: a.deadline as string | null,
        place: a.place as string | null,
        code: a.code as string | null,
        amount: a.amount as string | null,
        suspicious: a.suspicious === 1,
      }),
    ),
    lastEvent: events[0] ?? null,
    route: route(db, id),
    events,
  }
}

/** Active parcels, and those delivered recently. */
export function listParcels(db: Database, supports: Supports, now = Date.now()): Parcel[] {
  const rows = db
    .prepare(
      `SELECT id FROM parcels WHERE direction = 'incoming' AND archived_at IS NULL AND (status <> 'delivered' OR updated_at > ?)
       ORDER BY updated_at DESC`,
    )
    .all(new Date(now - KEEP_DELIVERED).toISOString())
  return rows.map((row) => {
    const { events: _events, ...parcel } = getParcel(db, row.id as number, supports, now)!
    return parcel
  })
}
