import { transaction, type Database } from './db/index.ts'
import { extract } from './extract/rules.ts'
import type { Mailbox } from './mail/imap.ts'
import { parseMail, type Mail } from './mail/parse.ts'
import { applyUpdate } from './parcels.ts'

export interface IngestReport {
  parcel: number
  ignored: number
  unrecognized: number
  failed: number
}

/** UIDs still to read. Failures are always retried; unrecognized mails only on request, after a rule change. */
function pendingUids(db: Database, mailbox: Mailbox, retryUnrecognized: boolean): number[] {
  const known = db
    .prepare("SELECT uid FROM emails WHERE uid_validity = ? AND result <> 'failed' AND (result <> 'unrecognized' OR ? = 0)")
    .all(mailbox.uidValidity, retryUnrecognized ? 1 : 0)
  const done = new Set(known.map((row) => row.uid as number))
  return mailbox.uids.filter((uid) => !done.has(uid))
}

export async function ingest(
  db: Database,
  mailbox: Mailbox,
  ownAddress: string,
  options: { retryUnrecognized?: boolean } = {},
): Promise<IngestReport> {
  const report: IngestReport = { parcel: 0, ignored: 0, unrecognized: 0, failed: 0 }
  const mails: { uid: number; mail: Mail }[] = []
  for await (const { uid, source } of mailbox.fetch(pendingUids(db, mailbox, options.retryUnrecognized ?? false))) {
    try {
      mails.push({ uid, mail: await parseMail(source) })
    } catch {
      report.failed++ // Not recorded, hence read again next time.
    }
  }
  mails.sort((a, b) => a.mail.date.getTime() - b.mail.date.getTime())

  const save = db.prepare(
    `INSERT INTO emails (message_id, uid_validity, uid, sender, subject, sent_at, result, detail, parcel_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (message_id) DO UPDATE SET uid_validity = excluded.uid_validity, uid = excluded.uid,
       result = excluded.result, detail = excluded.detail, parcel_id = excluded.parcel_id`,
  )
  const seen = db.prepare("SELECT 1 FROM emails WHERE message_id = ? AND result IN ('parcel', 'ignored')")

  for (const { uid, mail } of mails) {
    const id = mail.messageId ?? `uid:${mailbox.uidValidity}:${uid}`
    const sentAt = mail.date.toISOString()
    const record = (result: keyof IngestReport, detail: string | null, parcelId: number | null) => {
      save.run(id, mailbox.uidValidity, uid, mail.from, mail.subject, sentAt, result, detail, parcelId)
      report[result]++
    }
    if (seen.get(id)) {
      // Same mail under a new UID, for example after the label was rebuilt.
      db.prepare('UPDATE emails SET uid_validity = ?, uid = ? WHERE message_id = ?').run(mailbox.uidValidity, uid, id)
      continue
    }
    try {
      transaction(db, () => {
        const extraction = extract(mail, ownAddress)
        if (extraction.kind === 'parcel') {
          const parcelId = applyUpdate(db, extraction, { occurredAt: sentAt, source: 'email', trusted: mail.authenticated })
          record('parcel', extraction.description, parcelId)
        } else {
          record(extraction.kind, extraction.kind === 'ignored' ? extraction.reason : null, null)
        }
      })
    } catch (error) {
      record('failed', (error as Error).message, null)
    }
  }
  return report
}
