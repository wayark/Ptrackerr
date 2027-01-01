import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDatabase, type Database } from '../src/db/index.ts'
import type { ParcelUpdate } from '../src/extract/types.ts'
import { ingest } from '../src/ingest.ts'
import type { Mailbox } from '../src/mail/imap.ts'
import { parseMail } from '../src/mail/parse.ts'
import { applyUpdate } from '../src/parcels.ts'

const PASS = 'Authentication-Results: mx.google.com; dmarc=pass header.from=x'
const source = (id: number, day: number, from: string, subject: string, html: string, auth = PASS) =>
  Buffer.from(
    `${auth}\r\nMessage-ID: <${id}@test>\r\nDate: ${new Date(Date.UTC(2026, 11, day)).toUTCString()}\r\n` +
      `From: ${from}\r\nSubject: ${subject}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`,
  )

function mailbox(mails: Buffer[], uidValidity = '1'): Mailbox & { read: number[] } {
  const read: number[] = []
  return {
    uidValidity,
    uids: mails.map((_, i) => i + 1),
    read,
    async *fetch(uids) {
      for (const uid of uids) {
        read.push(uid)
        yield { uid, source: mails[uid - 1]! }
      }
    },
  }
}

const count = (db: Database, table: string) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n
const update = (values: Partial<ParcelUpdate>): ParcelUpdate => ({ kind: 'parcel', direction: 'incoming', description: 'x', ...values })
const at = (day: number, trusted = true) => ({ occurredAt: new Date(Date.UTC(2026, 11, day)).toISOString(), source: 'email', trusted })

const CAINIAO = 'a@eu-service.cainiao.com'
const mails = [
  source(1, 5, CAINIAO, 'DOFR0000000000001HD - Livraison =?utf-8?Q?r=C3=A9ussie?=', '<p>ok</p>'),
  source(2, 3, CAINIAO, 'DOFR0000000000001HD - Echec de livraison', '<p>ok</p>'),
  source(3, 4, 'a@unknown.test', 'Bonjour', '<p>ok</p>'),
]

test('groups mails, orders them by date and is idempotent', async () => {
  const db = openDatabase(':memory:')
  assert.deepEqual(await ingest(db, mailbox(mails), 'me@test'), { parcel: 2, ignored: 0, unrecognized: 1, failed: 0 })
  assert.equal(count(db, 'parcels'), 1)
  assert.equal(db.prepare('SELECT status FROM parcels').get()!.status, 'delivered')

  const again = mailbox(mails)
  await ingest(db, again, 'me@test')
  assert.deepEqual(again.read, [])

  const retry = mailbox(mails)
  await ingest(db, retry, 'me@test', { retryUnrecognized: true })
  assert.deepEqual(retry.read, [3])

  // Gmail renumbers mails when the label is rebuilt.
  await ingest(db, mailbox(mails, '2'), 'me@test')
  assert.equal(count(db, 'tracking_events'), 2)
  assert.equal(count(db, 'emails'), 3)
})

test('only trusts the topmost Gmail authentication header', async () => {
  const forged = `Authentication-Results: mx.google.com; dmarc=fail\r\n${PASS}`
  assert.equal((await parseMail(source(1, 1, 'a@b.c', 's', 'x'))).authenticated, true)
  assert.equal((await parseMail(source(1, 1, 'a@b.c', 's', 'x', forged))).authenticated, false)
})

test('reads HTML-only mails without links', async () => {
  const html = '<style>p{}</style><p>Votre&nbsp;colis <a href="https://a.test/?x=1&amp;y=2">ici</a></p>'
  const mail = await parseMail(source(1, 1, 'a@b.c', 's', html))
  assert.deepEqual([mail.text, mail.urls], ['Votre colis ici', ['https://a.test/?x=1&y=2']])
})

test('joins an order and its tracking number, but keeps split orders apart', () => {
  const db = openDatabase(':memory:')
  const order = { merchant: 'Shop', orderNumber: '1' }
  const first = applyUpdate(db, update(order), at(1))
  assert.equal(applyUpdate(db, update({ ...order, carrier: 'dhl', trackingNumber: 'A' }), at(2)), first)
  assert.equal(applyUpdate(db, update({ carrier: 'dhl', trackingNumber: 'A' }), at(3)), first)
  assert.notEqual(applyUpdate(db, update({ ...order, carrier: 'dhl', trackingNumber: 'B' }), at(4)), first)
  assert.notEqual(applyUpdate(db, update({ ...order, merchant: 'Other' }), at(5)), first)
})

test('a delivered parcel stays delivered and has nothing left to do', () => {
  const db = openDatabase(':memory:')
  const number = { trackingNumber: 'A' }
  applyUpdate(db, update({ ...number, status: 'available_for_pickup', action: { type: 'pickup', code: '1' } }), at(1))
  applyUpdate(db, update({ ...number, status: 'delivered' }), at(2))
  applyUpdate(db, update({ ...number, status: 'in_transit' }), at(3))
  assert.equal(db.prepare('SELECT status FROM parcels').get()!.status, 'delivered')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM required_actions WHERE done_at IS NULL').get()!.n, 0)
})

test('an unverified sender cannot replace or close a genuine action', () => {
  const db = openDatabase(':memory:')
  const customs = (amount: string) => update({ trackingNumber: 'A', action: { type: 'customs', amount } })
  const action = () => ({ ...db.prepare('SELECT amount, suspicious, done_at FROM required_actions').get() })
  applyUpdate(db, customs('EUR 1'), at(1))
  applyUpdate(db, customs('EUR 999'), at(2, false))
  applyUpdate(db, update({ trackingNumber: 'A', resolves: 'customs' }), at(3, false))
  assert.deepEqual(action(), { amount: 'EUR 1', suspicious: 0, done_at: null })

  const other = openDatabase(':memory:')
  applyUpdate(other, customs('EUR 999'), at(1, false))
  assert.equal(other.prepare('SELECT suspicious FROM required_actions').get()!.suspicious, 1)
})

test('a parcel I send is never listed as incoming', () => {
  const db = openDatabase(':memory:')
  applyUpdate(db, update({ trackingNumber: 'A' }), at(1))
  applyUpdate(db, update({ trackingNumber: 'A', direction: 'outgoing' }), at(2))
  applyUpdate(db, update({ trackingNumber: 'A' }), at(3))
  assert.equal(db.prepare('SELECT direction FROM parcels').get()!.direction, 'outgoing')
})
