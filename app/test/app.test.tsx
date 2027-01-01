import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.tsx'
import { demo } from '../src/demo.ts'

// No WebGL here: the globe fails, which must leave everything else usable.
vi.mock('../src/components/GlobeView.tsx', () => ({
  default: () => {
    throw new Error('no WebGL')
  },
}))

let down = false
const calls: { method: string; path: string; body: unknown }[] = []

beforeEach(() => {
  down = false
  calls.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('ResizeObserver', class {
    callback: (entries: object[]) => void
    constructor(callback: (entries: object[]) => void) {
      this.callback = callback
    }
    observe() {
      this.callback([{ contentRect: { width: 500, height: 500 } }])
    }
    disconnect() {}
  })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (down) throw new TypeError('offline')
    const call = { method: init?.method ?? 'GET', path: url.replace('/api', ''), body: init?.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    return Response.json(demo(call.method, call.path, call.body))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function start() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
  return { client, user: userEvent.setup(), detail: () => screen.getByRole('complementary') }
}

test('shows the list and the pickup code, even without the globe', async () => {
  const { user, detail } = start()
  await user.click(await screen.findByRole('button', { name: /Leboncoin/ }))
  expect(await within(detail()).findByText('123456')).toBeTruthy()
  expect(await screen.findByText(/globe ne peut pas s'afficher/)).toBeTruthy()
})

test('a category shows its routes, then folds', async () => {
  const { user, detail } = start()
  const heading = await screen.findByRole('button', { name: /^En cours/ })
  await user.click(heading)
  expect(within(detail()).getByText('4 colis sur le globe')).toBeTruthy()
  expect(within(detail()).getByText('1 sans position connue')).toBeTruthy()
  // Opening a parcel, then closing it, comes back to the category.
  await user.click(screen.getByRole('button', { name: /Maison du thé/ }))
  await user.click(await within(detail()).findByRole('button', { name: 'Fermer' }))
  expect(within(detail()).getByText('4 colis sur le globe')).toBeTruthy()
  await user.click(heading)
  expect(heading.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('button', { name: /Maison du thé/ })).toBeNull()
})

test('warns about a suspicious request', async () => {
  const { user, detail } = start()
  await user.click(await screen.findByRole('button', { name: /Boutique inconnue/ }))
  expect(await within(detail()).findByText('Demande suspecte')).toBeTruthy()
  expect(within(detail()).getByText(/n'est pas sur le globe/)).toBeTruthy()
})

test('adds a parcel by hand, then a step', async () => {
  const { user, detail } = start()
  await user.click(await screen.findByRole('button', { name: /Ajouter un colis/ }))
  const submit = screen.getByRole('button', { name: 'Ajouter' }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  await user.type(screen.getByLabelText('Nom du colis'), 'Vinyle')
  await user.click(submit)
  await within(await screen.findByRole('complementary')).findByRole('heading', { name: 'Vinyle' })
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ label: 'Vinyle' })

  await user.click(within(detail()).getByRole('button', { name: 'Ajouter une étape' }))
  await user.selectOptions(screen.getByLabelText('Statut'), 'delivered')
  await user.click(screen.getByRole('button', { name: "Ajouter l'étape" }))
  await waitFor(() => expect(within(detail()).getByText('Livré')).toBeTruthy())
})

test('renaming does not send the tracking number again', async () => {
  const { user, detail } = start()
  await user.click(await screen.findByRole('button', { name: /Clavier mécanique/ }))
  await user.click(await within(detail()).findByRole('button', { name: 'Modifier' }))
  const name = screen.getByLabelText('Nom du colis')
  await user.clear(name)
  await user.type(name, 'Clavier')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await within(detail()).findByRole('heading', { name: 'Clavier' })
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ label: 'Clavier' })
})

test('keeps the last data when the server is down', async () => {
  const { client } = start()
  await screen.findByRole('button', { name: /Leboncoin/ })
  down = true
  await client.invalidateQueries()
  expect((await screen.findByRole('alert')).textContent).toMatch(/dernières données affichées/)
  expect(screen.getByRole('button', { name: /Leboncoin/ })).toBeTruthy()
})
