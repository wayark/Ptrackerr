// Step 0: does Ship24 cover La Poste, Colissimo and Cainiao?
// Without a number: shows the quota (free). With a number: may use one shipment of the quota.
import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { loadEnv, requireEnv, ROOT } from './env.ts'

interface TrackingEvent {
  status: string | null
  occurrenceDatetime: string | null
  location: string | null
  courierCode: string | null
  statusMilestone: string | null
}
interface Tracking {
  shipment: { statusMilestone: string | null } | null
  events: TrackingEvent[] | null
}
interface Quota {
  plan: { name: string; type: string }
  quota: { limit: number | null; used: number; remaining: number | null }
}

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    courier: { type: 'string' },
    postcode: { type: 'boolean', default: false }, // Sends DEST_POSTCODE, required by Mondial Relay.
  },
})
const trackingNumber = positionals[0]?.replace(/\s/g, '').toUpperCase()
if (trackingNumber && !/^[A-Z0-9\-_/.]{5,50}$/.test(trackingNumber)) {
  console.error('Numéro de suivi invalide')
  process.exit(1)
}

loadEnv()
const key = requireEnv('SHIP24_API_KEY')

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://api.ship24.com/public/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000), // The first call may take up to a minute.
  })
  const json = (await response.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null
  if (response.status === 429) throw new Error('trop de requêtes, réessaie dans une minute')
  if (!response.ok || !json?.data) {
    throw new Error(`HTTP ${response.status} : ${json?.errors?.map((e) => e.message).join(' ; ') ?? 'réponse illisible'}`)
  }
  return json.data
}

async function showQuota(): Promise<void> {
  const { quotas } = await call<{ quotas: Quota[] }>('/quotas')
  for (const { plan, quota } of quotas) {
    console.log(`Quota ${plan.name} (${plan.type}) : ${quota.used} utilisés / ${quota.limit ?? 'illimité'}`)
  }
}

async function main(): Promise<void> {
  // The quota endpoint allows 5 requests per minute, so it is read once per run.
  if (!trackingNumber) return showQuota()

  console.log('Recherche en cours (jusqu’à 1 minute)...')
  // Keep this payload stable: Ship24 creates a new tracker whenever a field changes.
  const data = await call<{ trackings: Tracking[] }>('/trackers/track', {
    trackingNumber,
    destinationCountryCode: 'FR',
    ...(args.courier && { courierCode: [args.courier] }),
    ...(args.postcode && { destinationPostCode: requireEnv('DEST_POSTCODE') }),
  })

  await mkdir(`${ROOT}data`, { recursive: true })
  const file = `${ROOT}data/ship24-${trackingNumber.replaceAll(/[^A-Z0-9]/g, '_')}.json`
  await writeFile(file, JSON.stringify(data, null, 2), { mode: 0o600 })

  for (const { shipment, events } of data.trackings) {
    const list = events ?? []
    const couriers = [...new Set(list.map((e) => e.courierCode).filter(Boolean))]
    console.log(`\nStatut : ${shipment?.statusMilestone ?? 'inconnu'}`)
    console.log(`Transporteurs détectés : ${couriers.join(', ') || 'aucun'}`)
    console.log(`Étapes : ${list.length}, dont ${list.filter((e) => e.location).length} avec un lieu`)
    for (const e of list) {
      console.log(`  ${e.occurrenceDatetime ?? '?'}  [${e.statusMilestone ?? '?'}]  ${e.location ?? '(sans lieu)'}  ${e.status ?? ''}`)
    }
    if (list.length === 0) console.log('Aucune étape pour le moment : relance la même commande dans quelques minutes.')
  }
  console.log(`\nRéponse complète : ${file}`)
  await showQuota()
}

try {
  await main()
} catch (error) {
  console.error('Échec Ship24 :', (error as Error).message)
  process.exitCode = 1
}
