import type { Health, Parcel } from 'shared'
import { useState } from 'react'
import { ago, carrierLabel, deadlineText, GROUP_LABEL, groupParcels, title, type Group } from '../model.ts'
import ui from '../ui.module.css'
import { AddParcel } from './AddParcel.tsx'
import styles from './Menu.module.css'
import { StatusTag } from './StatusTag.tsx'

const GROUPS = Object.keys(GROUP_LABEL) as Group[]

function Item({ parcel, selected, onSelect }: { parcel: Parcel; selected: boolean; onSelect: () => void }) {
  const urgent = parcel.actions.find((a) => a.deadline)?.deadline
  const name = title(parcel)
  const details = [parcel.merchant !== name && parcel.merchant, parcel.trackingNumbers[0] && carrierLabel(parcel.trackingNumbers[0].carrier)]
  return (
    <li>
      <button type="button" className={`${styles.item} ${selected ? styles.selected : ''}`} aria-current={selected || undefined} onClick={onSelect}>
        <span className={styles.title}>{name}</span>
        <span className={styles.line}>
          <StatusTag status={parcel.status} />
          <span className={styles.note}>{ago(parcel.updatedAt)}</span>
        </span>
        {urgent ? (
          <span className={styles.urgent}>{deadlineText(urgent)}</span>
        ) : (
          details.some(Boolean) && <span className={styles.note}>{details.filter(Boolean).join(', ')}</span>
        )}
      </button>
    </li>
  )
}

interface Props {
  parcels: Parcel[] | undefined
  error: Error | null
  health: Health | undefined
  selectedId: number | null
  /** The category whose routes are on the globe. */
  shownGroup: Group | null
  onSelect: (id: number) => void
  onShowGroup: (group: Group | null) => void
  onSync: () => void
}

export function Menu({ parcels, error, health, selectedId, shownGroup, onSelect, onShowGroup, onSync }: Props) {
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<Group[]>(['todo', 'active'])
  const groups = groupParcels(parcels ?? [])
  // First click: show the routes. Click again: back to the overview, folded.
  const toggle = (group: Group) => {
    const shown = group === shownGroup && selectedId === null
    setOpen(shown ? open.filter((g) => g !== group) : [...open.filter((g) => g !== group), group])
    onShowGroup(shown ? null : group)
  }
  return (
    <nav className={styles.menu} aria-label="Colis">
      <div className={styles.head}>
        <h1 className={styles.brand}>Ptrackerr</h1>
        {adding ? (
          <AddParcel
            onClose={() => setAdding(false)}
            onAdded={(id) => {
              setAdding(false)
              onSelect(id)
            }}
          />
        ) : (
          <button type="button" className={ui.button} onClick={() => setAdding(true)}>
            + Ajouter un colis
          </button>
        )}
      </div>

      <div className={styles.groups}>
        {!parcels && <p className={styles.empty} style={{ paddingTop: 14 }}>{error ? 'Colis indisponibles.' : 'Chargement...'}</p>}
        {parcels?.length === 0 && (
          <p className={styles.empty} style={{ paddingTop: 14 }}>Aucun colis. Ils apparaîtront ici dès qu'un mail de livraison arrive.</p>
        )}
        {GROUPS.map(
          (group) =>
            groups[group].length > 0 && (
              <section key={group} className={styles.group}>
                <button
                  type="button"
                  className={`${styles.heading} ${group === 'todo' ? styles.todo : ''} ${group === shownGroup ? styles.selected : ''}`}
                  aria-expanded={open.includes(group)}
                  title="Afficher tous les trajets"
                  onClick={() => toggle(group)}
                >
                  <span>{GROUP_LABEL[group]}</span>
                  <span>{groups[group].length}</span>
                </button>
                {open.includes(group) && (
                  <ul>
                    {groups[group].map((p) => (
                      <Item key={p.id} parcel={p} selected={p.id === selectedId} onSelect={() => onSelect(p.id)} />
                    ))}
                  </ul>
                )}
              </section>
            ),
        )}
      </div>

      <div className={styles.foot}>
        {error && <p className={ui.error} role="alert">Serveur injoignable{parcels ? ', dernières données affichées.' : '.'}</p>}
        {health?.problems.map((problem) => <p key={problem} className={ui.error}>{problem}</p>)}
        <div className={styles.line}>
          <span>{health?.syncing ? 'Mise à jour en cours...' : health?.lastSyncAt ? `Mis à jour ${ago(health.lastSyncAt)}` : 'Pas encore à jour'}</span>
          <button type="button" className={ui.link} disabled={!health || health.syncing} onClick={onSync}>Actualiser</button>
        </div>
        {health?.ship24 && health.ship24.limit !== null && <p>Ship24 : {health.ship24.used} colis sur {health.ship24.limit} ce mois-ci</p>}
        {health && health.unrecognizedMails.length > 0 && (
          <details>
            <summary>Mails non reconnus : {health.unrecognizedMails.length}</summary>
            <ul>
              {health.unrecognizedMails.map((m) => <li key={`${m.at}${m.subject}`}>{m.sender} : {m.subject}</li>)}
            </ul>
          </details>
        )}
      </div>
    </nav>
  )
}
