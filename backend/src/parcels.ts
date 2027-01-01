import type { Status } from 'shared'
import type { Database } from './db/index.ts'
import type { ParcelUpdate } from './extract/types.ts'

interface Context {
  occurredAt: string
  source: string
  /** False when the sender could not be verified: actions are then flagged. */
  trusted: boolean
}

function findParcel(db: Database, update: ParcelUpdate): number | undefined {
  if (update.trackingNumber) {
    const row = db.prepare('SELECT parcel_id FROM tracking_numbers WHERE number = ?').get(update.trackingNumber)
    if (row) return row.parcel_id as number
  }
  if (!update.orderNumber || !update.merchant) return undefined
  // An order can be split: a parcel that already has another number from this carrier is a different one.
  const row = db
    .prepare(
      `SELECT p.id FROM parcels p
       WHERE p.order_number = ? AND p.merchant = ?
         AND (? IS NULL OR NOT EXISTS (
           SELECT 1 FROM tracking_numbers t WHERE t.parcel_id = p.id AND t.carrier IS ?))
       ORDER BY p.id DESC LIMIT 1`,
    )
    .get(update.orderNumber, update.merchant, update.trackingNumber ?? null, update.carrier ?? null)
  return row?.id as number | undefined
}

/** Latest known status. A delivered parcel stays delivered, unless I say otherwise afterwards. */
export function computeStatus(db: Database, parcelId: number): Status {
  const row = db
    .prepare(
      `SELECT status FROM tracking_events e WHERE parcel_id = ?1 AND status IS NOT NULL
       ORDER BY
         source = 'manual' AND occurred_at > COALESCE(
           (SELECT MAX(occurred_at) FROM tracking_events WHERE parcel_id = ?1 AND status = 'delivered' AND source <> 'manual'), '9') DESC,
         status = 'delivered' AND source <> 'manual' DESC,
         occurred_at DESC, id DESC
       LIMIT 1`,
    )
    .get(parcelId)
  return (row?.status as Status | undefined) ?? 'unknown'
}

/** Brings the status, the date and the actions in line with the events. */
export function settle(db: Database, parcelId: number): void {
  const status = computeStatus(db, parcelId)
  db.prepare(
    `UPDATE parcels SET status = ?2,
       updated_at = COALESCE((SELECT MAX(occurred_at) FROM tracking_events WHERE parcel_id = ?1), updated_at)
     WHERE id = ?1`,
  ).run(parcelId, status)
  if (status === 'delivered') {
    db.prepare(
      'UPDATE required_actions SET done_at = (SELECT updated_at FROM parcels WHERE id = ?1) WHERE parcel_id = ?1 AND done_at IS NULL',
    ).run(parcelId)
    return
  }
  // The carrier is moving the parcel again, so the address question is settled.
  db.prepare(
    `UPDATE required_actions AS a SET done_at = e.at
     FROM (SELECT MAX(occurred_at) AS at FROM tracking_events
           WHERE parcel_id = ?1 AND status IN ('out_for_delivery', 'available_for_pickup')) AS e
     WHERE a.parcel_id = ?1 AND a.type = 'address' AND a.done_at IS NULL AND e.at > a.requested_at`,
  ).run(parcelId)
}

function updateActions(db: Database, parcelId: number, update: ParcelUpdate, context: Context): void {
  const { action } = update
  if (action) {
    db.prepare(
      `INSERT INTO required_actions (parcel_id, type, deadline, place, code, amount, suspicious, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (parcel_id, type) DO UPDATE SET
         deadline = excluded.deadline, place = excluded.place, code = excluded.code, amount = excluded.amount,
         suspicious = excluded.suspicious, requested_at = excluded.requested_at,
         done_at = CASE WHEN done_at >= excluded.requested_at THEN done_at END
       WHERE excluded.requested_at >= requested_at AND excluded.suspicious <= suspicious`,
    ).run(
      parcelId, action.type, action.deadline ?? null, action.place ?? null, action.code ?? null, action.amount ?? null,
      context.trusted ? 0 : 1, context.occurredAt,
    )
  }
  if (update.resolves && context.trusted) {
    db.prepare('UPDATE required_actions SET done_at = ?1 WHERE parcel_id = ?2 AND type = ?3 AND done_at IS NULL AND requested_at <= ?1').run(
      context.occurredAt, parcelId, update.resolves,
    )
  }
}

export function applyUpdate(db: Database, update: ParcelUpdate, context: Context): number {
  let id = findParcel(db, update)
  if (id === undefined) {
    const result = db
      .prepare("INSERT INTO parcels (origin, direction, created_at, updated_at) VALUES ('email', ?, ?, ?)")
      .run(update.direction, context.occurredAt, context.occurredAt)
    id = Number(result.lastInsertRowid)
  }
  if (update.trackingNumber) {
    db.prepare('INSERT INTO tracking_numbers (number, parcel_id, carrier) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(
      update.trackingNumber, id, update.carrier ?? null,
    )
  }
  db.prepare(
    'INSERT INTO tracking_events (parcel_id, source, occurred_at, status, description) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
    // An unverified sender may not change the status.
  ).run(id, context.source, context.occurredAt, context.trusted ? (update.status ?? null) : null, update.description)
  updateActions(db, id, update, context)
  // Existing values win, so that a label typed by hand is never overwritten.
  db.prepare(
    `UPDATE parcels SET
       direction = CASE WHEN ? = 'outgoing' THEN 'outgoing' ELSE direction END,
       label = COALESCE(label, ?), merchant = COALESCE(merchant, ?), order_number = COALESCE(order_number, ?)
     WHERE id = ?`,
  ).run(
    update.direction, update.label ?? null, update.merchant ?? null, update.orderNumber ?? null, id,
  )
  settle(db, id)
  return id
}
