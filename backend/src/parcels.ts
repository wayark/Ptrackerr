import type { Database } from './db/index.ts'
import type { ParcelUpdate, Status } from './extract/types.ts'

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

/** Latest known status; a delivered parcel stays delivered. */
export function computeStatus(db: Database, parcelId: number): Status {
  const row = db
    .prepare(
      `SELECT status FROM tracking_events WHERE parcel_id = ? AND status IS NOT NULL
       ORDER BY status = 'delivered' DESC, occurred_at DESC, id DESC LIMIT 1`,
    )
    .get(parcelId)
  return (row?.status as Status | undefined) ?? 'unknown'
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
  if (!context.trusted) return
  const close = (type: string) =>
    db
      .prepare('UPDATE required_actions SET done_at = ? WHERE parcel_id = ? AND type = ? AND done_at IS NULL AND requested_at <= ?')
      .run(context.occurredAt, parcelId, type, context.occurredAt)
  if (update.resolves) close(update.resolves)
  if (update.status === 'delivered') ['pickup', 'customs', 'address'].forEach(close)
  // The carrier is moving the parcel again, so the address question is settled.
  if (update.status === 'out_for_delivery' || update.status === 'available_for_pickup') close('address')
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
  ).run(id, context.source, context.occurredAt, update.status ?? null, update.description)
  updateActions(db, id, update, context)
  // Existing values win, so that a label typed by hand is never overwritten.
  db.prepare(
    `UPDATE parcels SET
       direction = CASE WHEN ? = 'outgoing' THEN 'outgoing' ELSE direction END,
       label = COALESCE(label, ?), merchant = COALESCE(merchant, ?), order_number = COALESCE(order_number, ?),
       status = ?, updated_at = MAX(updated_at, ?)
     WHERE id = ?`,
  ).run(
    update.direction, update.label ?? null, update.merchant ?? null, update.orderNumber ?? null,
    computeStatus(db, id), context.occurredAt, id,
  )
  return id
}
