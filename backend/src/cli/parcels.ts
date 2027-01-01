import { parseArgs } from 'node:util'
import { databasePath } from '../config.ts'
import { openDatabase } from '../db/index.ts'

// --mask hides numbers and codes, to share the output safely.
const { values } = parseArgs({ options: { mask: { type: 'boolean', default: false }, all: { type: 'boolean', default: false } } })
const show = (value: unknown) => (values.mask ? String(value).replace(/\d(?=\d{2})/g, '*') : String(value))

const db = openDatabase(databasePath())
const parcels = db
  .prepare("SELECT * FROM parcels WHERE archived_at IS NULL AND (direction = 'incoming' OR ?) ORDER BY updated_at DESC")
  .all(values.all ? 1 : 0)

for (const p of parcels) {
  const numbers = db.prepare('SELECT number, carrier FROM tracking_numbers WHERE parcel_id = ?').all(p.id!)
  const events = db.prepare('SELECT * FROM tracking_events WHERE parcel_id = ? ORDER BY occurred_at').all(p.id!)
  const actions = db.prepare('SELECT * FROM required_actions WHERE parcel_id = ? AND done_at IS NULL').all(p.id!)
  const title = [p.merchant, p.label].filter(Boolean).join(' - ') || 'Colis'
  console.log(`\n#${p.id} ${title}  [${p.status}]${p.direction === 'outgoing' ? '  (envoyé)' : ''}`)
  for (const n of numbers) console.log(`   ${n.carrier ?? '?'} ${show(n.number)}`)
  if (p.order_number) console.log(`   commande ${show(p.order_number)}`)
  for (const a of actions) {
    const details = [a.deadline && `avant le ${a.deadline}`, a.place, a.code && `code ${values.mask ? '***' : a.code}`, a.amount]
    console.log(`   ! ${a.type}${a.suspicious ? ' SUSPECT' : ''} : ${details.filter(Boolean).join(', ')}`)
  }
  for (const e of events) console.log(`   ${String(e.occurred_at).slice(0, 16).replace('T', ' ')}  ${e.description}`)
}

const unread = db.prepare("SELECT sender, subject, sent_at FROM emails WHERE result IN ('unrecognized', 'failed') ORDER BY sent_at").all()
if (unread.length > 0) console.log(`\nMails non reconnus : ${unread.length}`)
for (const m of unread) console.log(`   ${String(m.sent_at).slice(0, 10)}  ${m.sender}  ${show(m.subject)}`)
db.close()
