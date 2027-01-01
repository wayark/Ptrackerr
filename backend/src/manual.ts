import type { createEventSchema, createParcelSchema, updateParcelSchema } from 'shared'
import type { z } from 'zod'
import { transaction, type Database } from './db/index.ts'
import { settle } from './parcels.ts'

export class Conflict extends Error {}

const ownerOf = (db: Database, number: string) =>
  db.prepare('SELECT t.parcel_id AS id, p.direction FROM tracking_numbers t JOIN parcels p ON p.id = t.parcel_id WHERE t.number = ?').get(number)

export function createParcel(db: Database, input: z.output<typeof createParcelSchema>): { id: number; created: boolean } {
  return transaction(db, () => {
    const now = new Date().toISOString()
    const owner = input.trackingNumber ? ownerOf(db, input.trackingNumber) : undefined
    if (owner) {
      // Adding it by hand means that I am expecting it.
      db.prepare("UPDATE parcels SET archived_at = NULL, direction = 'incoming', label = COALESCE(label, ?) WHERE id = ?").run(
        input.label ?? null, owner.id!,
      )
      return { id: owner.id as number, created: false }
    }
    const result = db
      .prepare("INSERT INTO parcels (origin, label, created_at, updated_at) VALUES ('manual', ?, ?, ?)")
      .run(input.label ?? null, now, now)
    const id = Number(result.lastInsertRowid)
    if (input.trackingNumber) {
      db.prepare('INSERT INTO tracking_numbers (number, parcel_id, carrier) VALUES (?, ?, ?)').run(input.trackingNumber, id, input.carrier ?? null)
    }
    return { id, created: true }
  })
}

export function updateParcel(db: Database, id: number, input: z.output<typeof updateParcelSchema>): void {
  transaction(db, () => {
    if (input.label !== undefined) db.prepare('UPDATE parcels SET label = ? WHERE id = ?').run(input.label, id)
    if (input.archived !== undefined) {
      db.prepare('UPDATE parcels SET archived_at = ? WHERE id = ?').run(input.archived ? new Date().toISOString() : null, id)
    }
    if (input.trackingNumber === undefined && input.carrier === undefined) return
    const numbers = db.prepare('SELECT number, carrier FROM tracking_numbers WHERE parcel_id = ?').all(id)
    if (numbers.length > 1) throw new Conflict('Ce colis a plusieurs numéros de suivi')
    const [current] = numbers
    const number = input.trackingNumber ?? (current?.number as string | undefined)
    if (!number) throw new Conflict('Ce colis n’a pas de numéro de suivi')
    if (number !== current?.number && ownerOf(db, number)) throw new Conflict('Ce numéro appartient déjà à un autre colis')
    const carrier = input.carrier !== undefined ? input.carrier : ((current?.carrier as string | null | undefined) ?? null)
    if (current) {
      // Steps of a wrong number belong to someone else's parcel.
      db.prepare('DELETE FROM tracking_events WHERE tracking_number = ?').run(current.number!)
      db.prepare('DELETE FROM tracking_numbers WHERE number = ?').run(current.number!)
    }
    db.prepare('INSERT INTO tracking_numbers (number, parcel_id, carrier) VALUES (?, ?, ?)').run(number, id, carrier)
    settle(db, id)
  })
}

const DEFAULT_TEXT: Record<string, string> = {
  announced: 'Annoncé', in_transit: 'En transit', customs: 'En douane', out_for_delivery: 'En cours de livraison',
  available_for_pickup: 'Disponible au point de retrait', delivered: 'Livré', exception: 'Problème signalé', unknown: 'Statut inconnu',
}

export function addEvent(db: Database, id: number, input: z.output<typeof createEventSchema>): void {
  transaction(db, () => {
    db.prepare(
      `INSERT INTO tracking_events (parcel_id, source, occurred_at, status, description, location)
       VALUES (?, 'manual', ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    ).run(
      id, new Date(input.at ?? Date.now()).toISOString(), input.status,
      input.description ?? DEFAULT_TEXT[input.status]!, input.place ?? null,
    )
    settle(db, id)
  })
}

export function deleteParcel(db: Database, id: number): void {
  const row = db.prepare('SELECT origin FROM parcels WHERE id = ?').get(id)
  if (row?.origin !== 'manual') throw new Conflict('Un colis issu d’un mail s’archive, il ne se supprime pas')
  db.prepare('DELETE FROM parcels WHERE id = ?').run(id)
}
