import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CreateEvent, Parcel, ParcelDetail, RequiredAction, Status, TrackingNumber } from 'shared'
import { useState, type FormEvent } from 'react'
import { api } from '../api.ts'
import { ACTION_LABEL, arrivalText, CARRIER_LABEL, carrierLabel, dateTime, deadlineText, GROUP_LABEL, placeName, STATUS_LABEL, title, trackingUrl, type Group } from '../model.ts'
import ui from '../ui.module.css'
import styles from './Detail.module.css'
import { StatusTag } from './StatusTag.tsx'

function Action({ action }: { action: RequiredAction }) {
  return (
    <section className={`${styles.alert} ${action.suspicious ? styles.suspicious : ''}`}>
      <h3>{action.suspicious ? 'Demande suspecte' : ACTION_LABEL[action.type]}</h3>
      {action.suspicious && <p>{ACTION_LABEL[action.type]}, mais l'expéditeur du mail n'a pas pu être vérifié. Ne paie rien depuis ce mail.</p>}
      {action.code && <p className={styles.code}>{action.code}</p>}
      {action.place && <p>{action.place}</p>}
      {action.amount && <p>{action.amount}</p>}
      {action.deadline && <p>{deadlineText(action.deadline)}</p>}
    </section>
  )
}

function Number({ tracking }: { tracking: TrackingNumber }) {
  const [copied, setCopied] = useState(false)
  const url = trackingUrl(tracking)
  return (
    <div>
      <dt>{carrierLabel(tracking.carrier)}</dt>
      <dd>{tracking.number}</dd>
      <dd className={ui.row}>
        {/* The clipboard only exists over HTTPS. */}
        {navigator.clipboard && (
          <button type="button" className={ui.link} onClick={() => navigator.clipboard.writeText(tracking.number).then(() => setCopied(true), () => {})}>
            {copied ? 'Copié' : 'Copier'}
          </button>
        )}
        {url && <a href={url} target="_blank" rel="noreferrer">Site du transporteur</a>}
      </dd>
      {!tracking.automatic && <dd className={ui.dim}>Suivi manuel : ajoute les étapes toi-même.</dd>}
      {tracking.problem && <dd className={ui.dim}>{tracking.problem}</dd>}
    </div>
  )
}

function useParcelMutation<T>(id: number, mutationFn: (input: T) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      onDone?.()
      await client.invalidateQueries({ queryKey: ['parcels'] })
      await client.invalidateQueries({ queryKey: ['parcel', id] })
    },
  })
}

function AddStep({ id, onClose }: { id: number; onClose: () => void }) {
  const [status, setStatus] = useState<Status>('in_transit')
  const [description, setDescription] = useState('')
  const add = useParcelMutation(id, (input: CreateEvent) => api.addEvent(id, input), onClose)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    add.mutate({ status, ...(description.trim() && { description }) })
  }
  return (
    <form className={ui.form} onSubmit={submit}>
      <label className={ui.field}>
        Statut
        <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {Object.entries(STATUS_LABEL).map(([value, text]) => value !== 'unknown' && <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      <label className={ui.field}>
        Note
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} />
      </label>
      {add.error && <p className={ui.error} role="alert">{add.error.message}</p>}
      <div className={ui.row}>
        <button type="submit" className={ui.primary} disabled={add.isPending}>Ajouter l'étape</button>
        <button type="button" className={ui.link} onClick={onClose}>Annuler</button>
      </div>
    </form>
  )
}

function Edit({ parcel, onClose }: { parcel: ParcelDetail; onClose: () => void }) {
  const only = parcel.trackingNumbers.length === 1 ? parcel.trackingNumbers[0]! : null
  const [label, setLabel] = useState(parcel.label ?? '')
  const [number, setNumber] = useState(only?.number ?? '')
  const [carrier, setCarrier] = useState(only?.carrier ?? '')
  const save = useParcelMutation(parcel.id, (input: Parameters<typeof api.update>[1]) => api.update(parcel.id, input), onClose)
  const canTrack = parcel.trackingNumbers.length < 2
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Only what changed: sending the number again would restart its tracking.
    const numberChanged = canTrack && number.trim() !== '' && number !== only?.number
    const carrierChanged = canTrack && number.trim() !== '' && carrier !== (only?.carrier ?? '')
    save.mutate({
      label: label.trim() || null,
      ...(numberChanged && { trackingNumber: number }),
      ...(carrierChanged && { carrier: carrier || null }),
    })
  }
  return (
    <form className={ui.form} onSubmit={submit}>
      <label className={ui.field}>
        Nom du colis
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} autoFocus />
      </label>
      {canTrack && (
        <>
          <label className={ui.field}>
            Numéro de suivi
            <input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={60} spellCheck={false} />
          </label>
          <label className={ui.field}>
            Transporteur
            <select value={carrier} onChange={(e) => setCarrier(e.target.value)}>
              <option value="">Détecter</option>
              {carrier && !CARRIER_LABEL[carrier] && <option value={carrier}>{carrier}</option>}
              {Object.entries(CARRIER_LABEL).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
        </>
      )}
      {save.error && <p className={ui.error} role="alert">{save.error.message}</p>}
      <div className={ui.row}>
        <button type="submit" className={ui.primary} disabled={save.isPending}>Enregistrer</button>
        <button type="button" className={ui.link} onClick={onClose}>Annuler</button>
      </div>
    </form>
  )
}

export function Detail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: parcel, error } = useQuery({ queryKey: ['parcel', id], queryFn: () => api.parcel(id) })
  const [form, setForm] = useState<'edit' | 'step' | 'delete' | null>(null)
  const close = () => setForm(null)
  const archive = useParcelMutation(id, () => api.update(id, { archived: true }), onClose)
  const remove = useParcelMutation(id, () => api.remove(id), onClose)

  if (!parcel) {
    return (
      <aside className={styles.detail} aria-label="Détail du colis">
        <p className={styles.empty}>{error ? error.message : 'Chargement...'}</p>
        {error && <button type="button" className={ui.link} onClick={onClose}>Fermer</button>}
      </aside>
    )
  }
  const position = parcel.route.at(-1)
  const failure = archive.error ?? remove.error
  return (
    <aside className={styles.detail} aria-label="Détail du colis">
      <header className={styles.top}>
        <div className={styles.bar}>
          <StatusTag status={parcel.status} />
          <button type="button" className={ui.link} onClick={onClose}>Fermer</button>
        </div>
        <h2>{title(parcel)}</h2>
        {parcel.merchant && parcel.merchant !== title(parcel) && <p className={ui.dim}>{parcel.merchant}</p>}
        {parcel.stale && <p className={ui.dim}>Aucune nouvelle depuis longtemps. S'il est arrivé, tu peux l'archiver.</p>}
      </header>

      {parcel.actions.map((action) => <Action key={action.type} action={action} />)}

      <dl className={styles.facts}>
        {parcel.estimatedDelivery && <div><dt>Arrivée estimée</dt><dd className={styles.arrival}>{arrivalText(parcel.estimatedDelivery)}</dd></div>}
        {parcel.trackingNumbers.map((t) => <Number key={t.number} tracking={t} />)}
        {parcel.orderNumber && <div><dt>Commande</dt><dd>{parcel.orderNumber}</dd></div>}
        {!position && <div><dt>Position</dt><dd>Inconnue, ce colis n'est pas sur le globe.</dd></div>}
        {position?.precision === 'country' && <div><dt>Position</dt><dd>Approximative, seul le pays est connu.</dd></div>}
      </dl>

      {form === 'edit' && <Edit parcel={parcel} onClose={close} />}
      {form === 'step' && <AddStep id={id} onClose={close} />}
      {form === 'delete' && (
        <div className={ui.form}>
          <p>Supprimer ce colis et son historique ?</p>
          <div className={ui.row}>
            <button type="button" className={ui.button} disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>Supprimer</button>
            <button type="button" className={ui.link} onClick={close}>Annuler</button>
          </div>
        </div>
      )}
      {failure && <p className={ui.error} role="alert">{failure.message}</p>}
      {form === null && (
        <div className={ui.row}>
          <button type="button" className={ui.link} onClick={() => setForm('edit')}>Modifier</button>
          <button type="button" className={ui.link} onClick={() => setForm('step')}>Ajouter une étape</button>
          <button type="button" className={ui.link} disabled={archive.isPending} onClick={() => archive.mutate(undefined)}>Archiver</button>
          {parcel.origin === 'manual' && <button type="button" className={ui.link} onClick={() => setForm('delete')}>Supprimer</button>}
        </div>
      )}

      <section className={styles.section}>
        <h3>Historique</h3>
        {parcel.events.length === 0 && <p>Aucune étape pour l'instant.</p>}
        <ol className={styles.events}>
          {parcel.events.map((event) => (
            <li key={event.id}>
              <span>{event.description}</span>
              <small>{[dateTime(event.at), event.place && placeName(event.place)].filter(Boolean).join(', ')}</small>
            </li>
          ))}
        </ol>
      </section>
    </aside>
  )
}

/** Nothing opened: says what the globe shows, and what it cannot show. */
export function NoSelection({ group, parcels }: { group: Group | null; parcels: Parcel[] }) {
  const missing = parcels.filter((p) => p.route.length === 0).length
  if (group) {
    return (
      <aside className={styles.detail} aria-label="Détail du colis">
        <header className={styles.top}>
          <h2>{GROUP_LABEL[group]}</h2>
          <p>{parcels.length - missing} colis sur le globe</p>
          {missing > 0 && <p className={ui.dim}>{missing} sans position connue</p>}
        </header>
      </aside>
    )
  }
  return (
    <aside className={styles.detail} aria-label="Détail du colis">
      <p className={styles.empty}>Choisis un colis pour voir son trajet, ou une catégorie pour voir tous les siens.</p>
    </aside>
  )
}
