import type { Config } from './config.ts'
import type { Database } from './db/index.ts'
import { ingest } from './ingest.ts'
import { withMailbox } from './mail/imap.ts'
import { cainiao } from './tracking/cainiao.ts'
import { geocodePending } from './tracking/geocode.ts'
import { refreshDue } from './tracking/refresh.ts'
import { createShip24 } from './tracking/ship24.ts'
import type { TrackingProvider } from './tracking/types.ts'

export interface Sync {
  /** Starts a run, or joins the current one. */
  run(): Promise<void>
  state(): { syncing: boolean; lastSyncAt: string | null; problems: string[] }
  quota(): Promise<{ used: number; limit: number | null } | null>
  supports(number: string, carrier: string | null): boolean
}

export function createSync(db: Database, config: Config): Sync {
  const ship24 = config.SHIP24_API_KEY ? createShip24(config.SHIP24_API_KEY, config.DEST_POSTCODE) : null
  const providers: TrackingProvider[] = ship24 ? [cainiao, ship24] : [cainiao]
  let current: Promise<void> | null = null
  let again = false
  let lastSyncAt: string | null = null
  let problems: string[] = []

  /** One source being down must not stop the others. */
  async function attempt(name: string, found: string[], step: () => Promise<string[] | void>): Promise<void> {
    try {
      found.push(...((await step()) ?? []))
    } catch (error) {
      const e = error as Error & { authenticationFailed?: boolean }
      found.push(`${name} : ${e.authenticationFailed ? 'connexion refusée, vérifie le mot de passe d’application' : e.message}`)
    }
  }

  async function runOnce(): Promise<void> {
    const found: string[] = []
    await attempt('Gmail', found, async () => {
      const report = await withMailbox(
        {
          user: config.IMAP_USER,
          password: config.IMAP_APP_PASSWORD,
          label: config.IMAP_LABEL,
          since: new Date(Date.now() - config.MAIL_LOOKBACK_DAYS * 86_400_000),
        },
        (mailbox) => ingest(db, mailbox, config.IMAP_USER),
      )
      if (report.failed > 0) return [`${report.failed} mail(s) illisible(s)`]
    })
    await attempt('Suivi', found, () => refreshDue(db, providers))
    await attempt('Positions', found, () => geocodePending(db))
    problems = found
    lastSyncAt = new Date().toISOString()
  }

  return {
    run() {
      if (current) {
        again = true // Something may have been added after the current run read the list.
        return current
      }
      current = (async () => {
        do {
          again = false
          await runOnce()
        } while (again)
      })().finally(() => (current = null))
      return current
    },
    state: () => ({ syncing: current !== null, lastSyncAt, problems }),
    quota: async () => (ship24 ? ship24.quota() : null),
    supports: (number, carrier) => providers.some((p) => p.supports(number, carrier)),
  }
}
