import { parseArgs } from 'node:util'
import { databasePath, mailConfig } from '../config.ts'
import { openDatabase } from '../db/index.ts'
import { ingest } from '../ingest.ts'
import { withMailbox } from '../mail/imap.ts'

const { values } = parseArgs({ options: { retry: { type: 'boolean', default: false } } })

try {
  const config = mailConfig()
  const db = openDatabase(databasePath())
  const since = new Date(Date.now() - config.MAIL_LOOKBACK_DAYS * 86_400_000)
  const report = await withMailbox(
    { user: config.IMAP_USER, password: config.IMAP_APP_PASSWORD, label: config.IMAP_LABEL, since },
    (mailbox) => ingest(db, mailbox, config.IMAP_USER, { retryUnrecognized: values.retry }),
  )
  db.close()
  console.log(
    `Nouveaux mails : ${report.parcel} liés à un colis, ${report.ignored} ignorés, ` +
      `${report.unrecognized} non reconnus, ${report.failed} en échec`,
  )
} catch (error) {
  const e = error as Error & { authenticationFailed?: boolean }
  console.error(e.authenticationFailed ? 'Gmail refuse la connexion : vérifie IMAP_USER et IMAP_APP_PASSWORD' : e.message)
  process.exitCode = 1
}
