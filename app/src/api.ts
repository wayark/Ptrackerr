import type { CreateEvent, CreateParcel, Health, Parcel, ParcelDetail, UpdateParcel } from 'shared'

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  // Removed from production builds, where MODE is never "demo".
  if (import.meta.env.MODE === 'demo') return (await import('./demo.ts')).demo(method, path, body) as T
  const response = await fetch(`/api${path}`, {
    method,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (response.status === 204) return undefined as T
  const json = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok || json === null) throw new Error(json?.error ?? 'Le serveur ne répond pas')
  return json
}

export const api = {
  parcels: () => request<Parcel[]>('GET', '/parcels'),
  parcel: (id: number) => request<ParcelDetail>('GET', `/parcels/${id}`),
  health: () => request<Health>('GET', '/health'),
  sync: () => request<unknown>('POST', '/sync'),
  create: (input: CreateParcel) => request<ParcelDetail>('POST', '/parcels', input),
  update: (id: number, input: UpdateParcel) => request<ParcelDetail>('PATCH', `/parcels/${id}`, input),
  remove: (id: number) => request<void>('DELETE', `/parcels/${id}`),
  addEvent: (id: number, input: CreateEvent) => request<ParcelDetail>('POST', `/parcels/${id}/events`, input),
}
