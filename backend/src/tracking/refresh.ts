import { transaction, type Database } from '../db/index.ts'
import { settle } from '../parcels.ts'
import { NotTrackable, type CarrierEvent, type TrackingProvider } from './types.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const CHECK_EVERY = 6 * HOUR
const GIVE_UP_AFTER = 60 * DAY
const REGISTER_WITHIN = 14 * DAY

interface DueNumber {
  number: string
  parcel_id: number
  carrier: string | null
  remote_id: string | null
  failures: number
  updated_at: string
}

export function saveEvents(db: Database, parcelId: number, number: string, events: CarrierEvent[]): void {
  // Carriers rewrite their history, so it is replaced. An empty answer never erases what is known.
  if (events.length === 0) return
  db.prepare('DELETE FROM tracking_events WHERE tracking_number = ?').run(number)
  const insert = db.prepare(
    `INSERT INTO tracking_events (parcel_id, source, occurred_at, status, description, location, country, tracking_number)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
  )
  // Oldest first: ids then break ties between steps recorded at the same second.
  for (const e of events.toSorted((a, b) => a.at.localeCompare(b.at))) {
    insert.run(parcelId, `carrier:${number}`, e.at, e.status, e.description, e.place ?? null, e.country ?? null, number)
  }
}

/** Checks every number that is due. Returns the problems met, in plain words. */
export async function refreshDue(db: Database, providers: TrackingProvider[], now = new Date()): Promise<string[]> {
  const due = db
    .prepare(
      `SELECT t.number, t.parcel_id, t.carrier, t.remote_id, t.failures, p.updated_at
       FROM tracking_numbers t JOIN parcels p ON p.id = t.parcel_id
       WHERE p.direction = 'incoming' AND p.archived_at IS NULL AND p.status <> 'delivered'
         AND p.updated_at > ? AND (t.next_check_at IS NULL OR t.next_check_at <= ?)
       ORDER BY p.updated_at DESC`,
    )
    .all(new Date(now.getTime() - GIVE_UP_AFTER).toISOString(), now.toISOString()) as unknown as DueNumber[]

  const problems: string[] = []
  const done = db.prepare(
    `UPDATE tracking_numbers SET checked_at = ?, next_check_at = ?, failures = ?, problem = ?, remote_id = COALESCE(?, remote_id)
     WHERE number = ?`,
  )
  const estimate = db.prepare('UPDATE tracking_numbers SET estimated_delivery = ? WHERE number = ?')
  const later = (ms: number) => new Date(now.getTime() + ms).toISOString()

  for (const item of due) {
    const provider = providers.find((p) => p.supports(item.number, item.carrier))
    if (!provider) continue
    try {
      const result = await provider.track({
        number: item.number,
        carrier: item.carrier,
        remoteId: item.remote_id,
        mayRegister: now.getTime() - Date.parse(item.updated_at) < REGISTER_WITHIN,
      })
      transaction(db, () => {
        saveEvents(db, item.parcel_id, item.number, result.events)
        settle(db, item.parcel_id)
        estimate.run(result.estimatedDelivery ?? null, item.number)
        done.run(now.toISOString(), later(CHECK_EVERY), 0, null, result.remoteId ?? null, item.number)
      })
    } catch (error) {
      const message = (error as Error).message
      if (error instanceof NotTrackable) {
        done.run(now.toISOString(), later(DAY), 0, message, null, item.number)
      } else {
        const wait = Math.min(DAY, 0.5 * HOUR * 2 ** item.failures)
        done.run(now.toISOString(), later(wait), item.failures + 1, message, null, item.number)
        if (!problems.includes(message)) problems.push(message)
      }
    }
  }
  return problems
}
