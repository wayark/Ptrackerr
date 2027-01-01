// Step 0: what do the mails in the Gmail label really contain?
// Read-only: the mailbox is opened with EXAMINE and no link is ever followed.
import { parseArgs } from 'node:util'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { loadEnv, requireEnv } from './env.ts'
import { extractUrls, findCandidates, guessType, mask } from './extract.ts'

const { values: args } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    full: { type: 'boolean', default: false },
    days: { type: 'string', default: '60' },
    limit: { type: 'string', default: '30' },
  },
})
const days = Number(args.days)
const limit = Number(args.limit)
if (!(days > 0) || !Number.isInteger(limit) || limit < 1) {
  console.error('--days et --limit doivent être des nombres positifs')
  process.exit(1)
}

loadEnv()
const label = requireEnv('IMAP_LABEL')
const client = new ImapFlow({
  host: 'imap.gmail.com',
  port: 993,
  secure: true,
  auth: { user: requireEnv('IMAP_USER'), pass: requireEnv('IMAP_APP_PASSWORD').replace(/\s/g, '') },
  logger: false,
})
client.on('error', () => {}) // Reported by the failing call below.

const show = (value: string) => (args.full ? value : mask(value))
const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1)

async function main(): Promise<void> {
  await client.connect()
  console.log('Connexion Gmail : OK')

  const mailboxes = await client.list()
  const mailbox = mailboxes.find((m) => m.path.toLowerCase() === label.toLowerCase())
  if (!mailbox) {
    console.error(`Label "${label}" introuvable. Vérifie son nom et « Afficher dans IMAP ».`)
    console.error(`Labels visibles : ${mailboxes.map((m) => m.path).join(', ')}`)
    process.exitCode = 1
    return
  }

  const opened = await client.mailboxOpen(mailbox.path, { readOnly: true })
  const since = new Date(Date.now() - days * 86_400_000)
  const uids = (await client.search({ since }, { uid: true })) || []
  console.log(`Label "${mailbox.path}" : ${opened.exists} mails, dont ${uids.length} sur ${days} jours`)
  if (args.check || uids.length === 0) return

  const types = new Map<string, number>()
  const senders = new Map<string, number>()
  let withNumber = 0
  const selected = uids.slice(-limit)

  for await (const message of client.fetch(selected, { source: true }, { uid: true })) {
    if (!message.source) continue
    const mail = await simpleParser(message.source)
    const html = mail.html || ''
    const text = mail.text ?? ''
    const subject = mail.subject ?? '(sans objet)'
    const sender = mail.from?.value[0]?.address?.split('@')[1] ?? 'inconnu'
    const urls = extractUrls(html)
    const candidates = findCandidates(`${subject}\n${text}`, urls)
    const type = guessType(subject, text)
    const auth = mail.headerLines.find((h) => h.key === 'authentication-results')?.line ?? ''
    const dmarc = /dmarc=(\w+)/i.exec(auth)?.[1] ?? 'absent'
    const hosts = [...new Set(urls.map((u) => URL.parse(u)?.hostname).filter(Boolean))]

    count(types, type)
    count(senders, sender)
    if (candidates.some((c) => c.kind !== 'amazon-order')) withNumber++

    console.log(`\n${mail.date?.toISOString().slice(0, 10) ?? '?'}  [${type}]  ${sender}  (dmarc: ${dmarc})`)
    // Subjects often hold names and numbers, so they are only shown on request.
    if (args.full) console.log(`  objet   : ${subject}`)
    for (const c of candidates) console.log(`  numéro  : ${show(c.value)}  (${c.kind}, ${c.source})`)
    if (candidates.length === 0) console.log(`  numéro  : aucun ; liens vers ${hosts.slice(0, 5).join(', ') || 'rien'}`)
  }

  console.log(`\n--- Bilan sur ${selected.length} mails ---`)
  console.log(`Avec un numéro de suivi probable : ${withNumber}`)
  console.log('Types :', Object.fromEntries(types))
  console.log('Expéditeurs :', Object.fromEntries(senders))
}

try {
  await main()
} catch (error) {
  const e = error as Error & { authenticationFailed?: boolean; responseText?: string }
  console.error(e.authenticationFailed ? 'Gmail refuse la connexion : vérifie IMAP_USER et IMAP_APP_PASSWORD.' : 'Échec Gmail :', e.responseText ?? e.message)
  process.exitCode = 1
} finally {
  if (client.usable) await client.logout()
  else client.close()
}
