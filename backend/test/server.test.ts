import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ParcelDetail } from 'shared'
import { openDatabase } from '../src/db/index.ts'
import { applyUpdate } from '../src/parcels.ts'
import { buildServer } from '../src/server.ts'
import type { Sync } from '../src/sync.ts'

function setup() {
  const db = openDatabase(':memory:')
  let runs = 0
  const sync: Sync = {
    run: async () => void runs++,
    state: () => ({ syncing: false, lastSyncAt: null, problems: [] }),
    quota: async () => ({ used: 1, limit: 10 }),
    supports: (_n, carrier) => carrier !== 'amazon',
  }
  const app = buildServer(db, sync)
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, headers = {}) => {
    const response = await app.inject({ method, url: `/api${url}`, headers, ...(payload && { payload }) })
    return { code: response.statusCode, body: (response.body ? response.json() : null) as ParcelDetail & { error?: string } }
  }
  return { db, call, runs: () => runs }
}
const mail = (day: number) => ({ occurredAt: new Date(Date.now() - day * 86_400_000).toISOString(), source: 'email', trusted: true })
const update = { kind: 'parcel', direction: 'incoming', description: 'x' } as const

test('adds a parcel by hand, once per number', async () => {
  const { call, runs } = setup()
  const first = await call('POST', '/parcels', { trackingNumber: 'ab 000 000 001 fr', label: 'Lampe' })
  assert.deepEqual([first.code, first.body.origin, first.body.trackingNumbers[0]?.number], [201, 'manual', 'AB000000001FR'])
  const again = await call('POST', '/parcels', { trackingNumber: 'AB000000001FR', label: 'Autre' })
  assert.deepEqual([again.code, again.body.id, again.body.label], [200, first.body.id, 'Lampe'])
  assert.equal(runs(), 2)
  for (const bad of [{}, { trackingNumber: '<b>' }, { label: 'x', extra: 1 }]) assert.equal((await call('POST', '/parcels', bad)).code, 400)
})

test('a later mail completes a parcel added by hand without renaming it', async () => {
  const { db, call } = setup()
  const { body } = await call('POST', '/parcels', { trackingNumber: 'AB000000001FR', label: 'Lampe' })
  const id = applyUpdate(db, { ...update, trackingNumber: 'AB000000001FR', label: 'Objet', merchant: 'ACME' }, mail(0))
  assert.equal(id, body.id)
  const after = (await call('GET', `/parcels/${id}`)).body
  assert.deepEqual([after.label, after.merchant], ['Lampe', 'ACME'])
})

test('follows a parcel by hand, and corrects a delivery announced by mistake', async () => {
  const { db, call } = setup()
  const id = applyUpdate(db, { ...update, trackingNumber: 'A0000', carrier: 'amazon', status: 'delivered' }, mail(1))
  assert.equal((await call('GET', `/parcels/${id}`)).body.trackingNumbers[0]?.automatic, false)
  const fixed = await call('POST', `/parcels/${id}/events`, { status: 'in_transit', place: 'Lyon' })
  assert.deepEqual([fixed.code, fixed.body.status, fixed.body.events[0]?.source], [201, 'in_transit', 'manual'])
  assert.equal((await call('POST', `/parcels/${id}/events`, { status: 'delivered' })).body.status, 'delivered')
  assert.equal((await call('POST', `/parcels/${id}/events`, { status: 'lost' })).code, 400)
})

test('corrects a number, and archives or deletes', async () => {
  const { db, call } = setup()
  const fromMail = applyUpdate(db, { ...update, trackingNumber: 'AAAAA' }, mail(1))
  const { body: manual } = await call('POST', '/parcels', { trackingNumber: 'BBBBB' })
  assert.equal((await call('PATCH', `/parcels/${manual.id}`, { trackingNumber: 'AAAAA' })).code, 409)
  const fixed = await call('PATCH', `/parcels/${manual.id}`, { trackingNumber: 'CCCCC', carrier: 'dhl' })
  assert.deepEqual(fixed.body.trackingNumbers.map((n) => [n.number, n.carrier]), [['CCCCC', 'dhl']])
  assert.equal((await call('DELETE', `/parcels/${fromMail}`)).code, 409)
  assert.equal((await call('DELETE', `/parcels/${manual.id}`)).code, 204)
  assert.equal((await call('GET', `/parcels/${manual.id}`)).code, 404)
  await call('PATCH', `/parcels/${fromMail}`, { archived: true })
  assert.deepEqual((await call('GET', '/parcels')).body, [])
})

test('the list hides sent and long delivered parcels, and flags silent ones', async () => {
  const { db, call } = setup()
  applyUpdate(db, { ...update, trackingNumber: 'SENT1', direction: 'outgoing' }, mail(1))
  applyUpdate(db, { ...update, trackingNumber: 'DONE1', status: 'delivered' }, mail(40))
  const old = applyUpdate(db, { ...update, trackingNumber: 'OLD01', status: 'in_transit' }, mail(25))
  const list = (await call('GET', '/parcels')).body as unknown as ParcelDetail[]
  assert.deepEqual(list.map((p) => [p.id, p.stale]), [[old, true]])
})

test('serves the interface next to the API', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-'))
  try {
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir, 'index.html'), '<title>x</title>')
    writeFileSync(join(dir, 'assets', 'a.js'), '1')
    const sync = { supports: () => true } as unknown as Sync
    const app = buildServer(openDatabase(':memory:'), sync, dir)
    const page = await app.inject('/')
    assert.deepEqual([page.statusCode, page.headers['cache-control']], [200, 'no-cache'])
    assert.match(String(page.headers['content-security-policy']), /default-src 'self'/)
    assert.match(String((await app.inject('/assets/a.js')).headers['cache-control']), /immutable/)
    assert.equal((await app.inject('/api/parcels')).headers['cache-control'], 'no-store')
    assert.equal((await app.inject('/../package.json')).statusCode, 404)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('answers the health check', async () => {
  assert.equal((await setup().call('GET', '/live')).code, 200)
})

test('refuses requests coming from other websites', async () => {
  const { call, runs } = setup()
  assert.equal((await call('POST', '/sync', undefined, { 'sec-fetch-site': 'cross-site' })).code, 403)
  assert.equal(runs(), 0)
  assert.equal((await call('POST', '/sync')).code, 202)
})
