import { databasePath, loadConfig } from '../config.ts'
import { openDatabase } from '../db/index.ts'
import { createSync } from '../sync.ts'

const db = openDatabase(databasePath())
const sync = createSync(db, loadConfig())
await sync.run()
const { problems } = sync.state()
console.log(problems.length > 0 ? `Terminé avec des problèmes :\n- ${problems.join('\n- ')}` : 'Synchronisation terminée')
db.close()
