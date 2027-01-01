import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api } from './api.ts'
import styles from './App.module.css'
import { Detail, NoSelection } from './components/Detail.tsx'
import { GlobeFrame } from './components/GlobeFrame.tsx'
import { Menu } from './components/Menu.tsx'
import { groupParcels, type Group } from './model.ts'

const MINUTE = 60_000

export function App() {
  const client = useQueryClient()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [shownGroup, setShownGroup] = useState<Group | null>(null)
  const parcels = useQuery({ queryKey: ['parcels'], queryFn: api.parcels, refetchInterval: MINUTE })
  const health = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
    refetchInterval: (query) => (query.state.data?.syncing ? 3000 : MINUTE),
  })
  const sync = useMutation({ mutationFn: api.sync, onSettled: () => client.invalidateQueries({ queryKey: ['health'] }) })

  // A finished sync may have changed anything.
  const lastSyncAt = health.data?.lastSyncAt
  useEffect(() => {
    if (!lastSyncAt) return
    void client.invalidateQueries({ queryKey: ['parcels'] })
    void client.invalidateQueries({ queryKey: ['parcel'] })
  }, [client, lastSyncAt])

  const group = useMemo(() => (shownGroup ? groupParcels(parcels.data ?? [])[shownGroup] : null), [parcels.data, shownGroup])

  return (
    <div className={styles.app}>
      <Menu
        parcels={parcels.data}
        error={parcels.error}
        health={health.data}
        selectedId={selectedId}
        shownGroup={shownGroup}
        onSelect={setSelectedId}
        onShowGroup={(next) => {
          setShownGroup(next)
          setSelectedId(null)
        }}
        onSync={() => sync.mutate()}
      />
      <GlobeFrame
        parcels={parcels.data ?? []}
        selected={parcels.data?.find((p) => p.id === selectedId) ?? null}
        group={group}
        onSelect={setSelectedId}
      />
      {selectedId === null ? <NoSelection group={shownGroup} parcels={group ?? []} /> : <Detail key={selectedId} id={selectedId} onClose={() => setSelectedId(null)} />}
    </div>
  )
}
