import { ImapFlow } from 'imapflow'

export interface RawMail {
  uid: number
  source: Buffer
}

export interface Mailbox {
  uidValidity: string
  uids: number[]
  fetch(uids: number[]): AsyncGenerator<RawMail>
}

interface Options {
  user: string
  password: string
  label: string
  since: Date
}

/** Opens the label read-only: nothing is ever changed, not even the seen flag. */
export async function withMailbox<T>(options: Options, run: (mailbox: Mailbox) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: options.user, pass: options.password },
    logger: false,
  })
  client.on('error', () => {}) // Also rejects the pending call, which reports it.
  try {
    await client.connect()
    const boxes = await client.list()
    const box = boxes.find((b) => b.path.toLowerCase() === options.label.toLowerCase())
    if (!box) throw new Error(`Label "${options.label}" introuvable dans Gmail`)
    const opened = await client.mailboxOpen(box.path, { readOnly: true })
    const uids = (await client.search({ since: options.since }, { uid: true })) || []
    return await run({
      uidValidity: String(opened.uidValidity),
      uids,
      async *fetch(wanted) {
        if (wanted.length === 0) return
        for await (const message of client.fetch(wanted, { source: true }, { uid: true })) {
          if (message.source) yield { uid: message.uid, source: message.source }
        }
      },
    })
  } finally {
    if (client.usable) await client.logout()
    else client.close()
  }
}
