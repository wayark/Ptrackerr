import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from '../api.ts'
import { CARRIER_LABEL } from '../model.ts'
import ui from '../ui.module.css'

export function AddParcel({ onAdded, onClose }: { onAdded: (id: number) => void; onClose: () => void }) {
  const client = useQueryClient()
  const [number, setNumber] = useState('')
  const [label, setLabel] = useState('')
  const [carrier, setCarrier] = useState('')
  const add = useMutation({
    mutationFn: api.create,
    onSuccess: async (parcel) => {
      client.setQueryData(['parcel', parcel.id], parcel)
      await client.invalidateQueries()
      onAdded(parcel.id)
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    add.mutate({
      ...(number.trim() && { trackingNumber: number }),
      ...(label.trim() && { label }),
      ...(carrier && { carrier }),
    })
  }
  return (
    <form className={ui.form} onSubmit={submit}>
      <label className={ui.field}>
        Numéro de suivi
        <input value={number} onChange={(e) => setNumber(e.target.value)} autoFocus autoComplete="off" spellCheck={false} maxLength={60} />
      </label>
      <label className={ui.field}>
        Nom du colis
        <input value={label} onChange={(e) => setLabel(e.target.value)} autoComplete="off" maxLength={120} />
      </label>
      <label className={ui.field}>
        Transporteur
        <select value={carrier} onChange={(e) => setCarrier(e.target.value)}>
          <option value="">Détecter</option>
          {Object.entries(CARRIER_LABEL).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      {add.error && <p className={ui.error} role="alert">{add.error.message}</p>}
      <div className={ui.row}>
        <button type="submit" className={ui.primary} disabled={add.isPending || (!number.trim() && !label.trim())}>Ajouter</button>
        <button type="button" className={ui.link} onClick={onClose}>Annuler</button>
      </div>
    </form>
  )
}
