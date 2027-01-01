import { existsSync } from 'node:fs'
import { APP_DIR, databasePath, loadConfig } from './config.ts'
import { openDatabase } from './db/index.ts'
import { buildServer } from './server.ts'
import { createSync } from './sync.ts'

const config = loadConfig()
const db = openDatabase(databasePath())
const sync = createSync(db, config)
const app = buildServer(db, sync, existsSync(APP_DIR) ? APP_DIR : undefined)

await app.listen({ host: config.HOST, port: config.PORT })
console.log(`Ptrackerr écoute sur http://${config.HOST}:${config.PORT}`)

const tick = () => void sync.run().catch((error) => app.log.error(error))
const timer = setInterval(tick, config.SYNC_INTERVAL_HOURS * 3_600_000)
tick()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer)
    await app.close()
    process.exit(0) // SQLite commits are atomic: an interrupted sync simply starts over.
  })
}
