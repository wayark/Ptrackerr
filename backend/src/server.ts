import Fastify, { type FastifyInstance } from 'fastify'
import { createEventSchema, createParcelSchema, updateParcelSchema, type Health } from 'shared'
import { z, ZodError } from 'zod'
import type { Database } from './db/index.ts'
import { addEvent, Conflict, createParcel, deleteParcel, updateParcel } from './manual.ts'
import type { Sync } from './sync.ts'
import { getParcel, listParcels } from './views.ts'

class NotFound extends Error {}
const params = z.object({ id: z.coerce.number().int().positive() })

export function buildServer(db: Database, sync: Sync): FastifyInstance {
  const app = Fastify({ logger: { level: 'warn' }, bodyLimit: 16_384 })

  // There is no login, so other websites must not be able to act through my browser.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'GET' && request.headers['sec-fetch-site'] === 'cross-site') {
      return reply.code(403).send({ error: 'Requête refusée' })
    }
  })

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof NotFound) return reply.code(404).send({ error: 'Colis introuvable' })
    if (error instanceof Conflict) return reply.code(409).send({ error: error.message })
    if (error instanceof ZodError) return reply.code(400).send({ error: error.issues[0]?.message ?? 'Données invalides' })
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) app.log.error(error)
    return reply.code(status).send({ error: status >= 500 ? 'Erreur interne' : (error as Error).message })
  })

  const detail = (id: number) => {
    const parcel = getParcel(db, id, sync.supports)
    if (!parcel) throw new NotFound()
    return parcel
  }
  const idOf = (request: { params: unknown }) => detail(params.parse(request.params).id).id
  const syncInBackground = () => void sync.run().catch((error) => app.log.error(error))

  app.get('/api/parcels', () => listParcels(db, sync.supports))
  app.get('/api/parcels/:id', (request) => detail(idOf(request)))

  app.post('/api/parcels', (request, reply) => {
    const { id, created } = createParcel(db, createParcelSchema.parse(request.body))
    syncInBackground()
    return reply.code(created ? 201 : 200).send(detail(id))
  })

  app.patch('/api/parcels/:id', (request) => {
    const id = idOf(request)
    const input = updateParcelSchema.parse(request.body)
    updateParcel(db, id, input)
    if (input.trackingNumber || input.carrier !== undefined) syncInBackground()
    return detail(id)
  })

  app.delete('/api/parcels/:id', (request, reply) => {
    deleteParcel(db, idOf(request))
    return reply.code(204).send()
  })

  app.post('/api/parcels/:id/events', (request, reply) => {
    const id = idOf(request)
    addEvent(db, id, createEventSchema.parse(request.body))
    return reply.code(201).send(detail(id))
  })

  app.post('/api/sync', (_request, reply) => {
    syncInBackground()
    return reply.code(202).send({ syncing: true })
  })

  // For the container health check: touches nothing but this process and the database.
  app.get('/api/live', () => {
    db.prepare('SELECT 1').get()
    return { ok: true }
  })

  app.get('/api/health', async (): Promise<Health> => {
    const mails = db.prepare("SELECT sender, subject, sent_at FROM emails WHERE result IN ('unrecognized', 'failed') ORDER BY sent_at DESC").all()
    return {
      ...sync.state(),
      unrecognizedMails: mails.map((m) => ({ sender: m.sender as string, subject: m.subject as string, at: m.sent_at as string })),
      ship24: await cachedQuota(),
    }
  })

  // Ship24 limits this call to 5 per minute.
  let quota: { at: number; value: Health['ship24'] } | null = null
  async function cachedQuota(): Promise<Health['ship24']> {
    if (!quota || Date.now() - quota.at > 10 * 60_000) {
      const value = await sync.quota().then((q) => q && { used: q.used, limit: q.limit }, () => null)
      quota = { at: Date.now(), value }
    }
    return quota.value
  }

  return app
}
