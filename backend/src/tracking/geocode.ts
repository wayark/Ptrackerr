import { z } from 'zod'
import type { Database } from '../db/index.ts'

// Carrier hubs whose names mean nothing, or something else, to a geocoder.
const HUBS: Record<string, [lat: number, lng: number]> = {
  'AE|DUBAI WORLD CENTRAL': [24.896, 55.161],
  'JP|KANSAI': [34.432, 135.23],
  // Nominatim files Hong Kong under China.
  'HK|': [22.35, 114.13],
  'HK|HONG KONG': [22.308, 113.918],
  'FR|ST EXUPERY': [45.726, 5.09],
  'FR|ROISSY': [49.01, 2.55],
}

const resultSchema = z.array(z.object({ lat: z.coerce.number(), lon: z.coerce.number() }))
const normalize = (place: string) => place.trim().toUpperCase().slice(0, 80)

type Lookup = (params: Record<string, string>) => Promise<[number, number] | null>

async function nominatim(params: Record<string, string>): Promise<[number, number] | null> {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.search = new URLSearchParams({ ...params, format: 'jsonv2', limit: '1' }).toString()
  const response = await fetch(url, {
    headers: { 'User-Agent': 'parcel-tracker/1.0' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Géocodage : HTTP ${response.status}`)
  const [hit] = resultSchema.parse(await response.json())
  return hit ? [hit.lat, hit.lon] : null
}

/** Fills the cache for every place seen so far. Only place names are sent, never an address. */
export async function geocodePending(db: Database, lookup: Lookup = nominatim, pause = 1100): Promise<void> {
  const pending = db
    .prepare(
      `SELECT DISTINCT UPPER(TRIM(COALESCE(e.location, ''))) AS name, e.country FROM tracking_events e
       WHERE e.country IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM places p WHERE p.name = UPPER(TRIM(COALESCE(e.location, ''))) AND p.country = e.country)
       UNION SELECT DISTINCT '', country FROM tracking_events e
       WHERE country IS NOT NULL AND NOT EXISTS (SELECT 1 FROM places p WHERE p.name = '' AND p.country = e.country)`,
    )
    .all() as { name: string; country: string }[]
  const save = db.prepare('INSERT OR IGNORE INTO places (name, country, lat, lng) VALUES (?, ?, ?, ?)')
  for (const { name, country } of pending) {
    let hit: [number, number] | null | undefined = HUBS[`${country}|${normalize(name)}`]
    if (!hit) {
      const countrycodes = country.toLowerCase()
      // Carriers sometimes give a region instead of a town, hence the free-form second try.
      const queries: Record<string, string>[] = name ? [{ city: name }, { q: name }] : [{ country }]
      for (const query of queries) {
        hit = await lookup({ ...query, countrycodes })
        await new Promise((resolve) => setTimeout(resolve, pause)) // Nominatim allows one request per second.
        if (hit) break
      }
    }
    save.run(name, country, hit?.[0] ?? null, hit?.[1] ?? null)
  }
}
